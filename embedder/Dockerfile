# The labels service (labels.py): the terrain's model, on the NAS, for the receiver only.
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY labels.py test_labels.py ./
ENV PYTHONUNBUFFERED=1
ENTRYPOINT ["python", "/app/labels.py"]
