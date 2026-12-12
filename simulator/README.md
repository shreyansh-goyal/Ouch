# Nimbus Datacenter simulator

Stands in for the datacenter's monitoring. One switch per customer server. Flipping a switch sends an event to Ouch right away:

```
POST {OUCH_URL}/api/events        { eventId, ref: "NW-001", status: "down" | "up" }
POST {OUCH_URL}/api/events/sync   { states: [{ ref, status }] }   every 30 s, fixes missed events
```

Both send the header `x-simulator-key`, which must equal `SIMULATOR_KEY` in Ouch's backend `.env`.

## Run

```
npm install
cp .env.example .env    # then set SIMULATOR_KEY
npm start               # http://localhost:5200
```

The servers are listed in `servers.json`. Each `ref` must match a customer reference in Ouch.
State is kept in memory, so after a restart every server is up again, and the first sync tells Ouch.
The page only listens on localhost, because anyone who can open it can take servers down.
