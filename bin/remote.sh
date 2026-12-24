# Where your sink runs, for the scripts that reach it over SSH. Sourced, not run.
#
# The settings are your own, so they are not in this repository. They come from deploy.env in a
# private folder beside it (SINK_PRIVATE names another one):
#   SINK_HOST          the server, as ssh knows it
#   SINK_REMOTE_DIR    where the code lives there
#   SINK_REMOTE_DATA   where the data lives there
#   SINK_ALLOCATION    the custody test's allocation list, a file in the same folder, if you run one
SINK_PRIVATE=${SINK_PRIVATE:-../private/practice-sink}
if [ ! -f "$SINK_PRIVATE/deploy.env" ]; then
  echo "no $SINK_PRIVATE/deploy.env: bin/remote.sh says what goes in it" >&2
  exit 1
fi
. "$SINK_PRIVATE/deploy.env"
: "${SINK_HOST:?not set in $SINK_PRIVATE/deploy.env}"
: "${SINK_REMOTE_DIR:?not set in $SINK_PRIVATE/deploy.env}"
: "${SINK_REMOTE_DATA:?not set in $SINK_PRIVATE/deploy.env}"
