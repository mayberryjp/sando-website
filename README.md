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

Detection dataset, port validation, ignore-list, host-editor, and topology
regression tests use Node's built-in test runner.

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

## Upstream devices

In Edit Host, use the optional **Upstream Devices** multi-select to assign the
firewalls, network switches, routers, or Wi-Fi access points a device connects to.
Options load from `GET /api/localhosts/upstream-devices`, exclude the current
device, and show friendly names with IP addresses (or MAC addresses for devices
without an IP). Existing selections are restored from `upstream_devices`.
Lookup failures show a notification and retry button without clearing selections.

Saving a changed selection sends `upstream_devices` in
`PUT /api/localhosts/{ip-or-mac}`. The array replaces the saved assignments;
clearing it sends `[]`. Unchanged selections are omitted, preserving them even
when the lookup fails. The backend validates references and updates or removes
them when upstream devices are renamed, deleted, or reclassified.

## Upstream interface

Host details display `connected_interface_name` as **Upstream Interface**, returned by
`GET /api/localhosts/{ip_address}` in uppercase, without changing the backend
value. The field is hidden when absent, null, or empty. This read-only value
is derived by the backend from Local Networks Configuration. The connected
network is not displayed.

## Topology prototype

Open **Topology** in the navigation bar or go to `/topology` for a full-width,
read-only network map. It loads the real inventory from `GET /api/localhosts`
and Local Networks configuration from `GET /api/configurations`. Reload the page
to load a new snapshot. The application uses its configured `VITE_API_BASE_URL`,
not a hardcoded example backend.

Connections come exclusively from `upstream_devices`, resolving IP or MAC
identifiers and retaining multiple upstream links. Tiers follow the recorded
upstream relationships: roots first, intermediate devices next, and endpoints
last. Top and intermediate tiers expand horizontally. Other end devices sharing
an upstream use up to two columns when space permits, falling back to one column
on narrow screens. Unlinked devices appear separately
below. Every device has its own bordered card with a threat-colored icon,
bold name, and visible IP address (or MAC if no IP exists). Cards are at most
220px wide with a compact 52px minimum height. Names longer than 20 characters
end in an ellipsis; hover or keyboard-focus for the full name, MAC, and network.
Tier spacing still uses the available page width. Card heights are measured so
wrapped addresses do not overlap neighboring devices or connections.
Orthogonal connections route around devices. Lines and arrowheads use subtle
colors per upstream network; unassigned networks use neutral gray. Icon threat
colors and neutral card borders are unchanged. Hovering or keyboard-focusing a
device keeps its direct connections bright above a single dimmed layer of other
links, including overlapping shared trunks. Container links from the same
recorded upstream to the same host/VLAN column collapse into one line ending at
that column's VLAN header, rather than a separate branch to every container.
Multiple recorded upstreams are retained. Focusing any connected container
highlights its column's corresponding connection.
Network membership alone never creates a device connection; devices without
recorded links remain visible without inferred connections.

`DOCKER_CONTAINER` devices with a resolvable `docker_host` appear inside a
neutral-bordered host box beneath its device card. Containers are grouped into
VLAN-labeled columns, with one vertical device list per network. Different VLAN
columns sit side by side when space permits and stack on narrow screens.
Hosts are positioned near their largest assigned container network; ties prefer
the host's own network, then network identifier. This changes placement only:
the host's own network and recorded connections remain unchanged. Missing VLAN
gateways do not create inferred links. Host boxes can also sit side by side.
Each retains its own icon, description,
address details, and upstream links. Icons use the same threat-score colors
as the host list, not network colors. Unassigned containers or missing Docker hosts
are shown separately, with invalid references and connection cycles reported
above the map. No ports, cable types, link speeds, or Internet links are inferred.

The map uses normal page scrolling, not an internally scrollable canvas. Cards
reflow when the window changes width without shrinking their text. There are no
pan or zoom controls. Click a device to open its details; hover or keyboard-focus
it to emphasize its links. Failed refreshes keep the previous snapshot visible
with an error.

## Dashboard detections

The dashboard loads all stored alerts from `GET /api/alerts/recent` without
`limit` or `offset`, preserving the API's newest-first `first_seen` ordering
and `id` tie-breaker. Time filters apply to the full loaded list using
`first_seen`; only the table paginates, at 50 rows per page by default.
There is no 50- or 100-detection dataset cap, so later pages remain accessible.

## Flow Explorer sorting

Click any Network Flows column header to toggle ascending, descending, or
unsorted order. Sorting applies only to the current page of loaded flows,
including search results, not all matching flows across pages. The selected
sort is reapplied when changing pages or refreshing. Details and protocols
sort by their displayed text; ports, packets, bytes, and times seen sort numerically.

## Settings navigation

Each settings tab has its own URL, such as `/settings/detections` or
`/settings/config-notifications`. Refreshing, bookmarking, and browser Back/Forward
preserve the selected subpage. `/settings` opens `/settings/home-network`.
Existing sender stats, synthetics, allowlist cleanup, and DHCP logs URLs remain
unchanged.

## Allow-list ports

### New Inbound Detection

Deploy the updated backend before enabling **Settings > Detections >
New Inbound Detection**, immediately after outbound detection. Its existing
Alert / Notify / ReNotify checkboxes save `NewInboundDetection` as 0-3
(disabled, record only, notify on new, notify on new and updated alerts).
Missing configuration defaults to disabled; saves refetch and verify persistence.
Changes apply on the next processor cycle without a restart.

Local means included in Local Networks, not simply a private IP. The detector
observes non-local clients contacting local services with destination port less
than or equal to source port; this does not confirm a successful connection.
Existing ignore rules, traffic filters, and host notification/exclusion settings
still apply. Changing ephemeral source ports updates the same alert.

Inbound **Allowlist Exact Flow** sends `AllowExactFlow` with the remote source,
local destination, service port, and protocol from recorded flow data, without
the ephemeral source port. The backend constructs the rule ID. Inbound
allowlisting without the required flow data reports an error instead of
guessing the protocol. Existing alert presentation is unchanged.

### Management networks

In **Settings > Detection Fine Tuning**, **Management Networks** follows Approved
DHCP Servers List. Enter comma-separated CIDRs, such as
`10.3.20.13/32, 10.4.20.0/24`. Saving posts `ManagementNetworks` as an array to
`POST /api/configurations`; leaving the field blank sends `[]` to clear exclusions.
Invalid networks are rejected by the backend with `400` and show an error notification.
Changes apply on the next processor run.

Only matching **sources** are excluded from `NewInboundDetection`. Destination
matches, outbound alerts, and other detections remain unaffected.

### Port validation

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

## Allowlist cleanup

Open **Settings > ALLOWLIST CLEANUP** at `/settings/allowlist-cleanup`.
The page reuses the Host Allow List table styling and loads all entries from
`GET /api/ignorelist/stale`. The backend decides eligibility; the frontend does
not use the browser clock to determine eligibility.
Columns show source, destination, port, protocol, **Created**, **Age**, and last seen.
**Created** shows the rule's `added` date as `yyyy-mm-dd`, without timezone conversion.
**Age** shows calendar days since creation relative to the browser's current date,
such as `36d ago`. Missing creation dates show `-` in both columns.
In both host allow lists and cleanup, source and destination show **local_description (IP address)**
when the host has a description; otherwise the IP address or wildcard is shown.
Both tables omit the Allow List ID and **Flows** columns. Cleanup also omits **Reason**, **Packets**, and **Bytes**.
On host pages, a **SELF** chip marks the source or destination matching
the host being viewed. Wildcards are not marked.
Host allow lists still show **Packets** and raw **Bytes** totals, including zero. These persistent counters
and timestamps come directly from each rule, not retained flow history or
host-local traffic. They cover the entire rule since tracking began; overlapping
rules each retain their full totals, so they are not summed as unique traffic.
Null activity shows
**Not observed**. **First Seen** and **Last Seen** display the supplied server-local
wall-clock value to the minute, without seconds or timezone conversion.
Desktop table cells stay on one line, with horizontal scrolling when needed.
Delete individual entries using `DELETE /api/ignorelist/{ignorelist_id}`.
Refresh reloads the list; failures display a notification and allow retry.
**Delete all eligible rules** requires confirmation and calls
`DELETE /api/ignorelist/stale` without a body. The server rechecks all rules,
including disabled rules and newly created rules with no recorded activity.
Eligibility is null `last_seen` or `last_seen` strictly older than 30 days.
The result reports the actual deletion count, including zero, and refreshes the
preview, policy, and any visible host allow list. Advanced links to this preview.

Policy requests to `GET /api/ignorelist` cache the array and exact ETag per backend.
A 304 retains the cached body. Host activity and cleanup previews always refresh
independently of policy ETags. Deployment requires an initialized backend schema;
the frontend does not migrate or backfill activity.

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

## Synthetics

Open **Settings > Synthetics** at `/settings/synthetics` to load
`GET /api/synthetics`. The compact chart shows loss percentage on the left axis
and average latency in seconds on the right, with separate NetFlow and IPFIX
series. Loss lines are solid and latency lines are dashed, using the same color
for each protocol: site orange for NetFlow and rose-red for IPFIX, matching the
table chips. Its 100-hour axis ends after the newest
reported hour and labels every two hours, without adding data for missing hours.
The table shows counts and latencies newest-first, paginated at 50 rows. Hours
with both sent and processed equal to zero are hidden from the table; real
zero-loss results remain visible. The chart retains its full 100-hour range.
Hours accept epoch seconds or timestamp strings and display in the user's local
timezone. Timestamp strings without an offset are interpreted as local time;
explicit timezone offsets are respected. Invalid hours trigger a load error
before rendering.

Loss values are displayed as returned, including probes still processing.
Current-hour rows have a **Current Hour** chip, and a warning explains that
the current hour includes loss while synthetics are being processed.
Null percentages and latencies display a dash in the table and gaps in the chart,
not zero. API latencies in milliseconds display as rounded whole seconds with
an `s` suffix, such as `75s`. Results refresh automatically every 60 seconds,
skipping updates while a request is in progress and stopping when the page is
closed. Failures show a notification without discarding previously loaded results.

## Sender stats

Open **Settings > SENDER STATS** at `/settings/sender-stats`.
The page loads `GET /api/senderstats` and refreshes every 60 seconds.
The chart shows parsed UDP packets grouped by exporter UDP source IP and
collector (NetFlow v5 or IPFIX). The table includes packet, flow, and error counts
for all senders and collectors.

The chart's time axis always spans 100 hours: the current UTC arrival-hour bucket
plus the previous 99, ending at the next hour boundary. Only reported records
within that window appear in the chronological chart and newest-first table;
missing hours are not zero-filled. Recorded zero counts are preserved.
Date labels appear every two hours across the full chart window, even with sparse data.
Timestamps display in the user's local timezone.
The current hour is marked **Current Hour**. Counts update at the configured collector
processing interval (60 seconds by default). Template-only IPFIX packets may
have positive packet counts with zero flows; parser-rejected datagrams contribute
only to errors. An empty response shows no senders, not invented sender history.
API failures show an error and retry action rather than an empty success.

## Technologies

- Vue 3
- TypeScript
- Socket.IO (for real-time updates)