# LangNepal — FastAPI backend serving the site and the /api REST API.
#
#   docker build -t langnepal .
#   docker run -p 8000:8000 langnepal          # http://localhost:8000  ·  API docs: /api/docs
#
# The image builds dist/ from the committed data at image build time. To refresh data without
# rebuilding the image, mount a dist/ produced elsewhere at /app/dist (see docker-compose.yml).

FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app

# Dependencies first for layer caching.
COPY pyproject.toml README.md ./
COPY langnepal ./langnepal
RUN pip install .

# Data, site and schema; build the static site + data files into /app/dist.
COPY site ./site
COPY data ./data
COPY schema ./schema
COPY site.config.json ./
COPY .github/ISSUE_TEMPLATE ./.github/ISSUE_TEMPLATE
ARG LANGNEPAL_COMMIT=""
ARG GITHUB_REPOSITORY=""
ENV LANGNEPAL_ROOT=/app \
    LANGNEPAL_DIST=/app/dist
RUN LANGNEPAL_COMMIT="${LANGNEPAL_COMMIT}" GITHUB_REPOSITORY="${GITHUB_REPOSITORY}" python -m langnepal build \
 && python -m langnepal check-graph

RUN useradd --system --uid 10001 --home /app langnepal && chown -R langnepal /app/dist
USER langnepal
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4).status == 200 else 1)"
CMD ["uvicorn", "langnepal.api.app:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
