#!/bin/sh
# When a proxy on the Docker host (tailscale serve, Caddy, nginx) sits in front of printLe,
# its requests reach this container from the Docker gateway. Trust the client address it
# adds to X-Forwarded-For from that gateway only, so login limits stay per person.
set -eu
conf=/etc/nginx/conf.d/00-host-proxy.conf
# Ignore browser-supplied protocol headers unless a host proxy is explicitly trusted.
echo 'map $scheme $printle_scheme { default $scheme; }' > "$conf"
[ "${PRINTLE_PROXY_ON_HOST:-false}" = "true" ] || exit 0
gateway=$(ip route | awk '/^default/ {print $3; exit}')
[ -n "$gateway" ] || { echo "trust-host-proxy: no default gateway found" >&2; exit 1; }
printf 'set_real_ip_from %s;\nreal_ip_header X-Forwarded-For;\nreal_ip_recursive on;\n' "$gateway" > "$conf"
cat >> "$conf" <<EOF
map "\$realip_remote_addr|\$http_x_forwarded_proto" \$printle_scheme {
    default \$scheme;
    "$gateway|https" https;
}
EOF
echo "trust-host-proxy: trusting X-Forwarded-For from $gateway"
