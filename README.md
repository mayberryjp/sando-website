# Sando Website

A Vue.js frontend for displaying IDS (Intrusion Detection System) statistics.

## Prerequisites

- Node.js (latest LTS version recommended)

## Setup

1. Install dependencies:
```bash
npm install
```

2. Run development server:
```bash
npm run dev
```
The application will be available at http://localhost:3030

## Build for Production

```bash
npm run build
```

## Tests

```bash
npm test
```

Detection dataset, port validation, and ignore-list request regression tests use
Node's built-in test runner.

## Preview Production Build

```bash
npm run preview
```

## Selecting an unused host IP

In Edit Host, hosts without an IPv4 address show a Local Network selector below
the IP Address input (also available when the input is cleared). Choose a configured
IPv4 network, labeled with its firewall interface name and CIDR, then click
**AUTO-SELECT UNUSED IP** to populate the IP Address field.

This calls `GET /api/localhosts/available-ip?network=<CIDR>`. The lookup excludes
known hosts and configured routers, but does not reserve, probe, or save the address.
Click **Save Changes** to apply it. Exhausted networks and lookup failures are
shown as notifications. Configure networks in Local Networks Configuration.

## Docker containers

In Edit Host, select the `DOCKER_CONTAINER` device category to reveal the optional,
clearable **Docker Host** selector. It loads eligible `LINUX_SERVER` and
`WINDOWS_SERVER` devices from `GET /api/localhosts/docker-hosts`, excluding the
device being edited. Labels use the server's friendly name, falling back to its IP.
Loading failures show a notification and a retry button.

Saving a container sends the selected server IP as `docker_host` in
`PUT /api/localhosts/{ip_address}`, or `null` to leave it unassigned or clear it.
Existing assignments are restored when editing. For other categories, the selector
is hidden and `docker_host` is omitted; the backend clears assignments when a
container changes classification.

## Upstream interface

Host details display `connected_interface_name` as **Upstream Interface**, returned by
`GET /api/localhosts/{ip_address}` in uppercase, without changing the backend
value. The field is hidden when absent, null, or empty. This read-only value
is derived by the backend from Local Networks Configuration. The connected
network is not displayed.

## Dashboard detections

The dashboard loads all stored alerts from `GET /api/alerts/recent` without
`limit` or `offset`, preserving the API's newest-first `first_seen` ordering
and `id` tie-breaker. Time filters apply to the full loaded list using
`first_seen`; only the table paginates, at 50 rows per page by default.
There is no 50- or 100-detection dataset cap, so later pages remain accessible.

## Allow-list ports

Allow-list actions preserve recorded port `0`, including ICMP and ICMPv6 flows.
Zero is a literal recorded port value, not a wildcard or an ICMP type/code filter.
Existing rule scopes and identifiers are unchanged; only an explicit any-port
action sends `"*"`.

The shared `POST /api/ignorelist` service validates destination ports (and source
ports when provided) and serializes decimal integer text as JSON numbers in the
range 0-65535. Missing, null, blank, and invalid ports are rejected before sending.
Backend validation errors are displayed without reporting success or refreshing
away the selected alert. Saved zero-port rules display `0` after reloading.
There is currently no manual allow-list rule form in this frontend.

## DHCP history

Open **Settings > DHCP Logs** at `/settings/dhcp-logs` to browse
`GET /api/dhcp/logs`. The table requests 50 events per page by default and shows
the backend's newest-first ordering. Two compact filters for client MAC and event
apply automatically. The MAC dropdown suggests addresses from browsed pages and
also accepts a typed address; matching is case-insensitive. Clear the MAC field
or select **All events** to remove a filter. Colored chips distinguish server
events and DHCP messages.
Expand a row to inspect its reason and full packet or worker details.

Times display in **Asia/Tokyo**. Unavailable fields display a dash.
History is retained for seven days;
offset pages may shift as new events arrive. Refresh retrieves the current page,
and API failures display an error with a retry action rather than empty history.

## Technologies

- Vue 3
- TypeScript
- Socket.IO (for real-time updates)