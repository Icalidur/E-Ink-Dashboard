#!/bin/sh
# Is someone at Tycho's desk? Looks for the USB network adapter on the dock.
# Runs on the spark host (not in the container), from cron, as {{SPARK_USER}}:
#
#   */2 * * * * sh {{SPARK_DASHBOARD_DIR}}/tycho-presence.sh # tycho-presence
exec sh "$(dirname "$0")/presence.sh" tycho {{TYCHO_DESK_MAC}}
