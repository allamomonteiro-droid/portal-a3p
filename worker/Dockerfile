FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY a3p_worker ./a3p_worker
RUN useradd --system --uid 10001 worker
USER worker
# Sem portas expostas: o worker só faz conexões de saída (Postgres e Storage).
CMD ["python", "-m", "a3p_worker.main"]
