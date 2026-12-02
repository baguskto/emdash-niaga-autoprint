#!/usr/bin/env bash
# End to end for the print station against a running example store (pnpm dev): sign in, create a station, place,
# pay and book two orders with the mock providers, let core's outbox deliver order.paid and shipment.booked, then
# claim, render and close each label exactly once, reprint one, print a test sheet, and print documents by hand.
# Prints PASS or FAIL per step; never prints tokens. JSON bodies are built with printf first: a literal {"a":1,"b":2}
# inside a nested "$( )" can be brace-expanded by bash into two requests.
set -u
BASE=${BASE:-http://localhost:4420}
DIR=$(mktemp -d)
ADMIN=$DIR/admin.jar BUYER=$DIR/buyer.jar
CORE=$BASE/_emdash/api/plugins/niaga-commerce
P=$BASE/_emdash/api/plugins/niaga-autoprint
A=$BASE/api/niaga
fails=0
check() { if [ "$2" = "$3" ]; then echo "PASS  $1"; else echo "FAIL  $1 (got '$2', want '$3')"; fails=$((fails + 1)); fi; }
jq_() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const d=JSON.parse(s);console.log(String((${1})(d)))}catch(e){console.log('ERR')}})"; }
admin() { curl -s -b "$ADMIN" -H "X-EmDash-Request: 1" "$@"; }
post() { admin -H "content-type: application/json" -d "$2" "$1"; }
status() { admin -o /dev/null -w '%{http_code}' -H "content-type: application/json" -d "$2" "$1"; }

curl -s -c "$ADMIN" -b "$ADMIN" -o /dev/null "$BASE/_emdash/api/setup/dev-bypass"
curl -s -c "$ADMIN" -b "$ADMIN" -o /dev/null "$BASE/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin"
check "signed in" "$(admin "$CORE/me" | jq_ 'd=>d.data.role')" superadmin
post "$CORE/import?stock=set" "@$(dirname "$0")/../seed/catalog.json" > /dev/null

STATION=$(post "$P/station/save?lang=id" '{"name":"Meja packing 1"}' | jq_ 'd=>d.data.id')
check "station created" "$([ "${#STATION}" -gt 6 ] && echo yes)" yes
check "station page state" "$(admin "$P/station?id=$STATION" | jq_ 'd=>d.data.station.name+"/"+d.data.capabilities.source')" "Meja packing 1/true"
S_BODY=$(printf '{"stationId":"%s"}' "$STATION")

VARIANT=$(curl -s "$A/products/kaos-polos-katun" | jq_ 'd=>d.variants.find(v=>v.sku==="KPK-HTM-M").id')
order() {
	rm -f "$BUYER"
	curl -s -c "$BUYER" -b "$BUYER" -H "content-type: application/json" -o /dev/null -d "$(printf '{"action":"add","variantId":%s,"qty":1}' "$VARIANT")" "$A/cart"
	local body
	body=$(printf '{"name":"%s","phone":"%s","address":{"line1":"Jl. Dago No. 12","areaId":"MOCK-40132","areaLabel":"Coblong, Bandung, Jawa Barat. 40132","postalCode":"40132"},"courier":{"code":"jne","service":"reg"}}' "$1" "$2")
	curl -s -c "$BUYER" -b "$BUYER" -H "content-type: application/json" -o "$DIR/order.json" -d "$body" "$A/checkout"
	local pay
	pay=$(jq_ 'd=>d.paymentUrl' < "$DIR/order.json")
	curl -s -o /dev/null -X POST -H "origin: $BASE" "$BASE$pay"
	jq_ 'd=>d.code' < "$DIR/order.json"
}
CODE1=$(order "Siti Aminah" "081234567890")
CODE2=$(order "Rina Wulandari" "081299998888")
ID1=$(admin "$CORE/orders?tab=needs_courier&q=$CODE1" | jq_ 'd=>d.data.rows[0].id')
ID2=$(admin "$CORE/orders?tab=needs_courier&q=$CODE2" | jq_ 'd=>d.data.rows[0].id')
check "two paid orders" "$([ "$ID1" != ERR ] && [ "$ID2" != ERR ] && echo yes)" yes
post "$CORE/orders/action" "$(printf '{"action":"book","ids":[%s,%s]}' "$ID1" "$ID2")" > /dev/null
post "$CORE/maintenance/run" '{"task":"minute"}' > /dev/null

WANT=$(printf '%s\n%s\n' "$CODE1" "$CODE2" | sort | paste -sd, -)
check "both labels wait in the queue" "$(admin "$P/station?id=$STATION" | jq_ 'd=>d.data.pending.filter(p=>p.kind==="shipping_label").map(p=>p.orderCode).sort().join(",")')" "$WANT"

CLAIM=$(post "$P/station/claim" "$S_BODY")
JOB=$(printf '%s' "$CLAIM" | jq_ 'd=>d.data.job.id')
check "claim returns a label page" "$(printf '%s' "$CLAIM" | jq_ 'd=>d.data.job.job_key.endsWith(":0")&&d.data.html.includes("data-code128=\"MOCK")&&d.data.html.includes("@page { size: 100mm 150mm")')" true
DONE=$(printf '{"jobId":%s,"ok":true}' "$JOB")
CLOSED=$(post "$P/station/complete" "$DONE")
check "close the job" "$(printf '%s' "$CLOSED" | jq_ 'd=>d.data.job.status')" printed
check "core recorded the print, server side" "$(printf '%s' "$CLOSED" | jq_ 'd=>d.data.core.recorded+"/"+d.data.core.printCount')" "true/1"
JOB_ORDER=$(printf '%s' "$CLOSED" | jq_ 'd=>d.data.job.order_id')
check "core's next step is hand over" "$(admin "$CORE/order?id=$JOB_ORDER" | jq_ 'd=>d.data.next')" handover
check "closing it again is refused" "$(status "$P/station/complete" "$DONE")" 409
JOB2=$(post "$P/station/claim" "$S_BODY" | jq_ 'd=>d.data.job.id')
check "second label claimed" "$([ "$JOB2" != "$JOB" ] && [ "$JOB2" != ERR ] && echo yes)" yes
post "$P/station/complete" "$(printf '{"jobId":%s,"ok":true}' "$JOB2")" > /dev/null
check "nothing left to claim" "$(post "$P/station/claim" "$S_BODY" | jq_ 'd=>d.data.job')" null
check "history shows both, printed by this station" "$(admin "$P/station?id=$STATION" | jq_ "d=>d.data.recent.filter(j=>j.station_id==='$STATION'&&j.status==='printed').length")" 2

REPRINT=$(post "$P/station/reprint" "$(printf '{"jobId":%s,"stationId":"%s"}' "$JOB" "$STATION")")
check "reprint is copy 2 and carries the mark" "$(printf '%s' "$REPRINT" | jq_ 'd=>d.data.job.copy===2&&d.data.html.includes("CETAK ULANG ke-2")')" true
post "$P/station/complete" "$(printf '{"jobId":%s,"ok":true}' "$(printf '%s' "$REPRINT" | jq_ 'd=>d.data.job.id')")" > /dev/null
check "test sheet" "$(admin "$P/document?kind=test_sheet&size=4x6in" | jq_ 'd=>d.data.html.includes("UJI CETAK")&&d.data.html.includes("101.6mm 152.4mm")')" true
check "labels by hand, 4 per A4" "$(admin "$P/document?kind=shipping_label&ids=$ID1,$ID2&size=A4-4up" | jq_ 'd=>d.data.documents.length+"/"+(d.data.html.match(/class="np-cell"/g)||[]).length')" "2/2"
check "the next copy of the reprinted label is #3" "$(admin "$P/document?kind=shipping_label&ids=$ID1,$ID2" | jq_ 'd=>d.data.html.includes("CETAK ULANG ke-3")')" true
check "invoice A5" "$(admin "$P/document?kind=invoice&ids=$ID1" | jq_ 'd=>d.data.html.includes("INVOICE")&&d.data.size')" A5
check "packing list" "$(admin "$P/document?kind=packing_list&ids=$ID1,$ID2" | jq_ 'd=>d.data.documents.length+"/"+d.data.html.includes("KPK-HTM-M")')" "2/true"
check "an unknown order is skipped with a reason" "$(admin "$P/document?kind=shipping_label&ids=999999" | jq_ 'd=>d.data.skipped[0].reason')" not_found
check "no login, no printing" "$(curl -s -o /dev/null -w '%{http_code}' "$P/station")" 401
rm -rf "$DIR"
echo "$fails failed"
exit $fails
