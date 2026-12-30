FROM registry.access.redhat.com/ubi8/python-311

ARG SERVICE

USER 0

# The base image lags behind security errata (e.g. CVE-2026-114406 in ca-certificates and
# CVE-2026-137827 in mod_http2), so apply every available update rather than single packages.
RUN dnf -y update && dnf clean all

COPY ./dist/apps/${SERVICE}/*.whl .
RUN chown -R 1001:0 ./

USER 1001:0

# Install the dependencies
RUN pip install --upgrade pip && \
  pip install *.whl && \
  pip install gunicorn
RUN python -m spacy download en_core_web_lg

# Run the application
CMD gunicorn -w 1 -b :3333 --timeout 600 --limit-request-field_size 32768 --access-logfile - --error-logfile - 'pii_service:app'
