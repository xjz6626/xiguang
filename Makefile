.PHONY: dev-be dev-fe test-be build-fe migrate

dev-be:
	cd backend && uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --reload

dev-fe:
	cd frontend && npm run dev

test-be:
	cd backend && pytest -v

build-fe:
	cd frontend && npm run build

migrate:
	cd backend && alembic upgrade head
