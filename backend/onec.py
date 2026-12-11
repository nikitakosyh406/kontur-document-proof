"""One-way 1C import with a separate credential and immutable source versions."""
import base64
import binascii
import hashlib
import secrets
from datetime import datetime
from pathlib import Path
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import Integer, String, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column
from .main import Base


class OneCLink(Base):
    __tablename__ = 'onec_links'
    document_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    instance_id: Mapped[str] = mapped_column(String(36))
    source_id: Mapped[str] = mapped_column(String(36))
    version: Mapped[int] = mapped_column(Integer)


class OneCConnection(Base):
    __tablename__ = 'onec_connections'
    instance_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    last_seen: Mapped[str] = mapped_column(String(40))
    platform: Mapped[str] = mapped_column(String(64))


def attach_onec(app, *, Base, Document, Event, Session, data_dir: Path, authorize, build_document, serialize, with_anchor, chain_connection, now):
    Base.metadata.create_all(app.state.engine)
    key_path = data_dir / 'onec-api-key.txt'
    if not key_path.exists():
        try:
            with key_path.open('x', encoding='utf-8') as file:
                file.write(secrets.token_urlsafe(32))
        except FileExistsError:
            pass
    key = key_path.read_text(encoding='utf-8').strip()

    def authorize_onec(x_api_key: Annotated[str | None, Header()] = None, x_onec_instance: Annotated[str | None, Header()] = None):
        if not x_api_key or not secrets.compare_digest(x_api_key, key):
            raise HTTPException(401, 'Требуется ключ обмена 1С')
        try:
            return str(UUID(x_onec_instance))
        except (ValueError, TypeError, AttributeError):
            raise HTTPException(422, 'Требуется UUID экземпляра базы 1С')

    router = APIRouter(prefix='/onec')

    @router.post('/ping')
    def ping(instance: Annotated[str, Depends(authorize_onec)]):
        with Session.begin() as db:
            db.merge(OneCConnection(instance_id=instance, last_seen=now(), platform='1С:Предприятие'))
        return {'status': 'ok', 'message': 'Обмен с Контуром доступен'}

    @router.post('/documents')
    def import_document(body: OneCDocument, instance: Annotated[str, Depends(authorize_onec)]):
        source_id = str(body.source_id)
        identity = f'{instance}/{source_id}/{body.version}'
        document_id = 'DOC-ONEC-' + hashlib.sha256(identity.encode()).hexdigest()[:32].upper()
        try:
            content = base64.b64decode(body.pdf_base64.replace('\r', '').replace('\n', ''), validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(422, 'Некорректный Base64 PDF')
        if len(content) > 20 * 1024 * 1024:
            raise HTTPException(413, 'Максимальный размер PDF — 20 МБ')
        document = build_document(content, body.filename, body.company, body.number, body.amount, body.document_date, document_id)

        def existing(db):
            stored = db.get(Document, document_id)
            if not stored:
                return None
            link = db.get(OneCLink, document_id)
            if not link or link.instance_id != instance or link.source_id != source_id or link.version != body.version:
                raise HTTPException(409, 'Конфликт идентификатора документа')
            if any(getattr(stored, field) != getattr(document, field) for field in ('hash', 'company', 'number', 'date', 'amount_minor', 'filename')):
                raise HTTPException(409, 'Версия уже передана. Для изменённого документа создайте новую версию.')
            return stored

        try:
            with Session.begin() as db:
                stored = existing(db)
                if stored is None:
                    db.add(document)
                    db.add(OneCLink(document_id=document_id, instance_id=instance, source_id=source_id, version=body.version))
                    db.add(Event(document_id=document_id, kind='onec_imported', created_at=now()))
                db.merge(OneCConnection(instance_id=instance, last_seen=now(), platform='1С:Предприятие'))
        except IntegrityError:
            # A simultaneous retry may have committed the same immutable version.
            with Session() as db:
                if existing(db) is None:
                    raise HTTPException(409, 'Конфликт параллельной отправки. Повторите запрос.')
        connection, error = chain_connection()
        with Session() as db:
            result = with_anchor(db, db.get(Document, document_id), connection, error)
            return {**result, 'source': 'onec', 'source_version': body.version}

    @router.get('/documents/{document_id}')
    def document_status(document_id: str, instance: Annotated[str, Depends(authorize_onec)]):
        connection, error = chain_connection()
        with Session.begin() as db:
            link = db.get(OneCLink, document_id)
            if not link or link.instance_id != instance:
                raise HTTPException(404, 'Документ этой базы не найден')
            db.merge(OneCConnection(instance_id=instance, last_seen=now(), platform='1С:Предприятие'))
            return {**with_anchor(db, db.get(Document, document_id), connection, error), 'source': 'onec', 'source_version': link.version}

    @app.get('/integration/onec', dependencies=[Depends(authorize)])
    def integration_state():
        with Session() as db:
            last_seen = db.scalar(select(func.max(OneCConnection.last_seen)))
            return {'configured': last_seen is not None, 'last_seen': last_seen, 'documents': db.scalar(select(func.count()).select_from(OneCLink)), 'instances': db.scalar(select(func.count()).select_from(OneCConnection))}

    app.state.onec_summary = integration_state
    app.include_router(router)


class OneCDocument(BaseModel):
    source_id: UUID
    version: int = Field(default=1, ge=1, le=999999)
    company: str = Field(min_length=1, max_length=200)
    number: str = Field(min_length=1, max_length=80)
    amount: str = Field(default='0', max_length=24)
    document_date: str = Field(pattern=r'^\d{4}-\d{2}-\d{2}$')
    filename: str = Field(default='act.pdf', min_length=1, max_length=250)
    pdf_base64: str = Field(min_length=1, max_length=29 * 1024 * 1024)
