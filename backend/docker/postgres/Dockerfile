# PostgreSQL 17 + pgvector (duplicate-detection embeddings) + PostGIS (geo routing).
# Based on the pgvector image because its Debian release is still served by the
# PostgreSQL apt repository, which the PostGIS package comes from.
FROM pgvector/pgvector:pg17
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-17-postgis-3 \
  && rm -rf /var/lib/apt/lists/*
