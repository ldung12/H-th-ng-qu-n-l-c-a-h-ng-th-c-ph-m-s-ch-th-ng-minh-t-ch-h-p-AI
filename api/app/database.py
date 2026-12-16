"""[CSDL] Thiết lập kết nối SQLite (SQLAlchemy), bật WAL mode, foreign_keys và busy_timeout."""

from pathlib import Path

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings

BASE_DIR = Path(__file__).resolve().parent.parent

db_url = settings.database_url
if db_url.startswith("sqlite:///./"):
    rel_path = db_url.replace("sqlite:///./", "")
    target_path = (BASE_DIR / rel_path).resolve()
    target_path.parent.mkdir(parents=True, exist_ok=True)
    db_url = f"sqlite:///{target_path.as_posix()}"
elif db_url.startswith("sqlite:///") and not db_url.startswith("sqlite:////") and not (len(db_url) > 11 and db_url[10] == ":"):
    rel_path = db_url.replace("sqlite:///", "")
    target_path = (BASE_DIR / rel_path).resolve()
    target_path.parent.mkdir(parents=True, exist_ok=True)
    db_url = f"sqlite:///{target_path.as_posix()}"

engine = create_engine(
    db_url,
    connect_args={"check_same_thread": False},
)


@event.listens_for(engine, "connect")
def _configure_sqlite(dbapi_connection, _connection_record) -> None:
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.execute("PRAGMA busy_timeout=5000")
    cursor.close()


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
