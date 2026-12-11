"""Local document registry with independently verified blockchain anchors."""
from __future__ import annotations

import hashlib
import io
import os
import secrets
from contextlib import asynccontextmanager
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Annotated
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, Field
from pypdf import PdfReader
from sqlalchemy import Boolean, Integer, LargeBinary, String, create_engine, select
from sqlalchemy.orm import DeclarativeBase, Mapped, defer, mapped_column, sessionmaker
from .blockchain import Blockchain, ChainError

ROOT = Path(__file__).resolve().parents[1]
LIMIT = 20 * 1024 * 1024


class Base(DeclarativeBase):
    pass


class Document(Base):
    __tablename__ = 'documents'
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    company: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(String(250))
    number: Mapped[str] = mapped_column(String(80))
    date: Mapped[str] = mapped_column(String(10))
    amount_minor: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(24), default='prepared')
    hash: Mapped[str] = mapped_column(String(64))
    filename: Mapped[str] = mapped_column(String(250))
    size: Mapped[int] = mapped_column(Integer)
    content: Mapped[bytes] = mapped_column(LargeBinary)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[str] = mapped_column(String(40))


class Event(Base):
    __tablename__ = 'events'
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    document_id: Mapped[str] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[str] = mapped_column(String(40))


class Anchor(Base):
    __tablename__ = 'anchors'
    document_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tx_hash: Mapped[str] = mapped_column(String(66))
    deployment_id: Mapped[str] = mapped_column(String(66))
    chain_id: Mapped[int] = mapped_column(Integer)
    contract_address: Mapped[str] = mapped_column(String(42))
    registrar: Mapped[str] = mapped_column(String(42))
    state: Mapped[str] = mapped_column(String(24))
    block_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    block_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    registered_at: Mapped[int | None] = mapped_column(Integer, nullable=True)


class VerifyRequest(BaseModel):
    document_id: str = Field(min_length=1, max_length=64)
    hash: str = Field(pattern=r'^[a-fA-F0-9]{64}$')


class RegistrationRequest(BaseModel):
    tx_hash: str | None = Field(default=None, pattern=r'^0x[a-fA-F0-9]{64}$')


def now() -> str:
    # Explicit offset avoids a dependency on host timezone/tzdata on Windows.
    from datetime import timedelta, timezone
    return datetime.now(timezone(timedelta(hours=5))).isoformat()


def demo_pdf() -> bytes:
    stream = 'BT /F1 18 Tf 50 770 Td (KONTUR - SAMPLE DOCUMENT) Tj 0 -35 Td /F1 12 Tf (Service acceptance certificate. Amount: 185000 RUB.) Tj ET'
    parts = ['%PDF-1.4\n']
    offsets = []
    objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', f'<< /Length {len(stream)} >>\nstream\n{stream}\nendstream']
    for index, obj in enumerate(objects, 1):
        offsets.append(len(''.join(parts)))
        parts.append(f'{index} 0 obj\n{obj}\nendobj\n')
    xref = len(''.join(parts))
    parts.append('xref\n0 6\n0000000000 65535 f \n' + ''.join(f'{offset:010d} 00000 n \n' for offset in offsets) + f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF')
    return ''.join(parts).encode('ascii')


def serialize(doc: Document) -> dict:
    return { 'id': doc.id, 'source': 'onec' if doc.id.startswith('DOC-ONEC-') else 'upload', 'number': doc.number, 'company': doc.company, 'initials': doc.company[:1].upper(), 'description': doc.description, 'date': datetime.strptime(doc.date, '%Y-%m-%d').strftime('%d.%m.%Y'), 'amount': doc.amount_minor / 100, 'status': doc.status, 'hash': doc.hash, 'filename': doc.filename, 'size': doc.size, 'is_demo': doc.is_demo, 'created_at': doc.created_at }


def build_document(content, filename, company, number, amount, document_date, document_id=None):
    company = company.strip()
    if not company:
        raise HTTPException(422, 'Укажите контрагента')
    try:
        value = Decimal(amount.replace(',', '.'))
        if not value.is_finite() or value < 0 or value > Decimal('9999999999.99') or value != value.quantize(Decimal('.01')):
            raise ValueError()
        minor = int(value * 100)
    except (InvalidOperation, ValueError):
        raise HTTPException(422, 'Сумма должна быть неотрицательной и содержать не более двух знаков после запятой')
    date = document_date or now()[:10]
    try:
        parsed = datetime.strptime(date, '%Y-%m-%d')
        if parsed.strftime('%Y-%m-%d') != date:
            raise ValueError()
    except ValueError:
        raise HTTPException(422, 'Дата должна быть в формате ГГГГ-ММ-ДД')
    if len(content) > LIMIT:
        raise HTTPException(413, 'Максимальный размер PDF — 20 МБ')
    if not content.startswith(b'%PDF-'):
        raise HTTPException(415, 'Ожидается PDF-документ')
    try:
        reader = PdfReader(io.BytesIO(content), strict=True)
        if reader.is_encrypted or not reader.pages:
            raise ValueError()
    except Exception:
        raise HTTPException(415, 'PDF повреждён, зашифрован или не содержит страниц')
    filename = (filename or 'document.pdf').replace('\\', '/').rsplit('/', 1)[-1][:250]
    doc_id = document_id or 'DOC-' + uuid4().hex.upper()
    doc = Document(id=doc_id, number=number.strip() or f'АКТ-{doc_id[4:12]}', company=company, description=filename, date=date, amount_minor=minor, hash=hashlib.sha256(content).hexdigest(), filename=filename, size=len(content), content=content, status='prepared', is_demo=False, created_at=now())
    return doc


def create_app(data_dir: Path | None = None, api_key: str | None = None) -> FastAPI:
    data_dir = data_dir or Path(os.environ.get('KONTUR_DATA_DIR', ROOT / 'data'))
    data_dir.mkdir(parents=True, exist_ok=True)
    key_path = data_dir / 'api-key.txt'
    if api_key is None:
        if not key_path.exists():
            try:
                with key_path.open('x', encoding='utf-8') as f:
                    f.write(secrets.token_urlsafe(32))
            except FileExistsError:
                pass
        api_key = key_path.read_text(encoding='utf-8').strip()
    if not api_key:
        raise RuntimeError('Empty API key')
    engine = create_engine(f'sqlite:///{(data_dir / "kontur.sqlite3").as_posix()}', connect_args={'check_same_thread': False})
    Base.metadata.create_all(engine)
    Session = sessionmaker(engine, expire_on_commit=False)
    chain = Blockchain(data_dir)

    def chain_connection():
        try:
            return chain.connect(), None
        except ChainError as error:
            return None, str(error)

    def with_anchor(db, doc, connection=None, chain_error=None):
        output = serialize(doc)
        anchor = db.get(Anchor, doc.id)
        output['anchor'] = None
        if anchor:
            output['anchor'] = {field: getattr(anchor, field) for field in ('tx_hash', 'chain_id', 'contract_address', 'registrar', 'block_number', 'registered_at')}
            if connection is None:
                output['status'] = 'unavailable'
                output['anchor']['message'] = chain_error or 'Блокчейн-сеть недоступна'
            elif anchor.deployment_id != connection[2]['deploymentBlockHash']:
                output['status'] = 'stale'
                output['anchor']['message'] = 'Запись относится к предыдущему развёртыванию контракта'
            else:
                try:
                    checked = chain.inspect(connection, doc.id, doc.hash, anchor.tx_hash)
                    output['status'] = checked['state']
                    output['anchor'].update({field: checked[field] for field in ('block_number', 'registered_at')})
                except Exception:
                    output['status'] = 'stale'
                    output['anchor']['message'] = 'Регистрация не подтверждается в текущей сети'
        return output

    @asynccontextmanager
    async def lifespan(app):
        yield
        engine.dispose()

    app = FastAPI(title='Контур API', version='0.2.0', lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.engine = engine

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, error):
        # Do not echo PDFs, credentials or other input values in validation errors.
        return JSONResponse(status_code=422, content={'detail': [{'loc': list(item['loc']), 'msg': item['msg']} for item in error.errors()]})

    def authorize(x_api_key: Annotated[str | None, Header()] = None):
        if x_api_key is None or not secrets.compare_digest(x_api_key, api_key):
            raise HTTPException(401, 'Требуется ключ доступа к API')

    protected = [Depends(authorize)]

    @app.get('/health')
    def health():
        return {'status': 'ok', 'blockchain': chain.configuration()['ready'], 'onec': getattr(app.state, 'onec_summary', lambda: {'configured': False})()['configured']}

    @app.get('/blockchain/config', dependencies=protected)
    def blockchain_config():
        return chain.configuration()

    @app.get('/documents', dependencies=protected)
    def list_documents():
        connection, error = chain_connection()
        with Session() as db:
            return [with_anchor(db, doc, connection, error) for doc in db.scalars(select(Document).options(defer(Document.content)).order_by(Document.created_at.desc()))]

    @app.post('/documents', status_code=201, dependencies=protected)
    async def upload_document(file: Annotated[UploadFile, File()], company: Annotated[str, Form(min_length=1, max_length=200)], number: Annotated[str, Form(max_length=80)] = '', amount: Annotated[str, Form(max_length=24)] = '0', document_date: Annotated[str, Form(max_length=10)] = ''):
        try:
            content = await file.read(LIMIT + 1)
        finally:
            await file.close()
        doc = build_document(content, file.filename, company, number, amount, document_date)
        with Session.begin() as db:
            db.add(doc)
            db.add(Event(document_id=doc.id, kind='uploaded', created_at=doc.created_at))
        return serialize(doc)

    @app.post('/examples', dependencies=protected)
    def example():
        with Session.begin() as db:
            doc = db.get(Document, 'DEMO-SAMPLE-001')
            if doc is None:
                content = demo_pdf()
                doc = Document(id='DEMO-SAMPLE-001', number='ПРИМЕР-001', company='ООО «Меридиан»', description='Пример акта выполненных работ', date=now()[:10], amount_minor=18500000, hash=hashlib.sha256(content).hexdigest(), filename='kontur-demo.pdf', size=len(content), content=content, status='prepared', is_demo=True, created_at=now())
                db.add(doc)
                db.add(Event(document_id=doc.id, kind='example_created', created_at=doc.created_at))
        return serialize(doc)

    @app.get('/documents/{document_id}', dependencies=protected)
    def detail(document_id: str):
        connection, error = chain_connection()
        with Session() as db:
            doc = db.get(Document, document_id)
            if not doc:
                raise HTTPException(404, 'Документ не найден')
            return with_anchor(db, doc, connection, error)

    @app.post('/documents/{document_id}/registration', dependencies=protected)
    def register(document_id: str, body: RegistrationRequest):
        try:
            connection = chain.connect()
            with Session.begin() as db:
                doc = db.get(Document, document_id)
                if doc is None:
                    raise HTTPException(404, 'Документ не найден')
                proof = chain.inspect(connection, doc.id, doc.hash, body.tx_hash)
                previous = db.get(Anchor, doc.id)
                changed = not previous or previous.tx_hash != proof['tx_hash'] or previous.state != proof['state'] or previous.deployment_id != proof['deployment_id']
                db.merge(Anchor(document_id=doc.id, **proof))
                if changed:
                    db.add(Event(document_id=doc.id, kind='registered' if proof['state'] == 'registered' else 'transaction_sent', created_at=now()))
            with Session() as db:
                return with_anchor(db, db.get(Document, document_id), connection)
        except ChainError as error:
            raise HTTPException(error.status, str(error))
        except HTTPException:
            raise
        except Exception as error:
            raise HTTPException(503, 'Не удалось проверить транзакцию в блокчейне') from error

    @app.get('/documents/{document_id}/file', dependencies=protected)
    def download(document_id: str):
        with Session() as db:
            doc = db.get(Document, document_id)
            if not doc:
                raise HTTPException(404, 'Документ не найден')
            if hashlib.sha256(doc.content).hexdigest() != doc.hash:
                raise HTTPException(409, 'Контроль целостности сохранённого PDF не пройден')
            from urllib.parse import quote
            return Response(doc.content, media_type='application/pdf', headers={'Content-Disposition': f"attachment; filename=document.pdf; filename*=UTF-8''{quote(doc.filename)}", 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'})

    @app.post('/verify', dependencies=protected)
    def verify(body: VerifyRequest):
        connection, error = chain_connection()
        with Session() as db:
            doc = db.get(Document, body.document_id.strip())
            reference = doc.hash if doc else None
            anchored = False
            proof = None
            if doc and connection:
                try:
                    record = chain.read(connection, doc.id)
                    if record:
                        proof = chain.inspect(connection, doc.id, record['hash'])
                        reference = record['hash']
                        anchored = proof['state'] == 'registered'
                except Exception:
                    raise HTTPException(503, 'Не удалось проверить запись в контракте. Повторите проверку.')
            return {'result': 'missing' if doc is None else 'match' if secrets.compare_digest(reference, body.hash.lower()) else 'mismatch', 'anchored': anchored, 'basis': 'blockchain' if anchored else 'server_reference', 'chain_message': error or ('Хеш зарегистрирован в локальной сети Hardhat' if anchored else 'В контракте пока нет записи этого документа'), 'proof': proof, 'is_demo': doc.is_demo if doc else False}

    @app.get('/events', dependencies=protected)
    def events():
        with Session() as db:
            return [{'id': event.id, 'document_id': doc.id, 'number': doc.number, 'company': doc.company, 'kind': event.kind, 'created_at': event.created_at, 'is_demo': doc.is_demo} for event, doc in db.execute(select(Event, Document).join(Document, Event.document_id == Document.id).order_by(Event.id.desc()))]

    from .onec import attach_onec
    attach_onec(app, Base=Base, Document=Document, Event=Event, Session=Session, data_dir=data_dir, authorize=authorize, build_document=build_document, serialize=serialize, with_anchor=with_anchor, chain_connection=chain_connection, now=now)
    return app
