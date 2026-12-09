# Multigames

Play **Knockout Foundry** (2–6 players), **Route Crew** (2–4 players) or **Signal Deck** (2–6 players) in a private browser party. A party has space for eight people including spectators, and the same invite works across games.

## Start on this computer

Use Node.js 22.18 or later. This release was tested with Node 24. On Windows PowerShell you can use `npm.cmd` for all the commands below.

```sh
npm ci
npm start
```

Open the [local game](http://127.0.0.1:4173). Choose a game, enter a guest name or leave it blank, select **Create party**, then **Copy invite**. A friend can also open the same site, choose **Join** and enter the eight-character code. To test with two seats on the same computer, use a different browser profile or a private window. Tabs in the same profile share a seat and the newest tab takes control.

### The party lobby

The host chooses a game and its settings. Each seated player selects **Ready up**, then the host selects **Start match**. A change to the game, settings or seated roster clears readiness. Switching to a smaller game keeps seats in party join order and moves overflow players to the spectator list. Each game retains its own lobby settings while the party exists.

Guests joining during play spectate. A refresh or short disconnect restores the seat and current view in the same browser. The server reserves a disconnected seat and its host controls for 90 seconds while turns continue. **Leave party** releases the seat immediately. From results, **Rematch in this party** reopens the lobby to play again or switch games. Rooms and results clear when the server stops.

### Knockout Foundry

Knock opponents off a platform arena with reversing conveyors and a moving overhead lift. More damage means greater knockback. The default match is first to two round wins, with two stocks per fighter and 75 seconds per round. The host can change each of those settings or switch the conveyors off. [Open Knockout Foundry locally](http://127.0.0.1:4173/?game=knockout-foundry)

| Action | Keyboard |
| --- | --- |
| Move | A and D or the left and right arrows |
| Jump or double jump | Space, W or the up arrow |
| Dash or dodge a hit | K or Shift |
| Quick strike or charged strike | Tap J or X, or hold and release |

Focus the arena to use the keyboard. Touch controls appear on phones and other touch devices. A fully charged strike releases on its own. A fall costs one stock. When the clock expires, the fighter with the most stocks wins, then lower damage breaks a tie. A tied round awards no round win. Spectators see the whole arena.

### Route Crew

Two to four players operate one freight train. Each shift starts with a shuffled, face-up list of delivery stations. The default is two deliveries on Canal Ward with 18 shared turns and a supply of eight Rail, three Bridge and two Wild cards. The host can change the board, supplies, turn budget and delivery goal. [Open Route Crew locally](http://127.0.0.1:4173/?game=route-crew)

1. On your turn, select a work card and a highlighted square. Rail builds on land, Bridge crosses water and Wild covers either. Extend the line connected to the freight yard by one orthogonal tile. Stations already have platforms, and rocks block construction.
2. Select **Drive** and a highlighted square to move the train up to three connected tiles. Finish the move at the next named station to deliver. The crew can build ahead or drive part of the way between construction turns.
3. A build, drive, pass or 60-second timeout spends one shared turn. The crew wins together on the last delivery. The shift ends in defeat if the turns expire or the remaining cards cannot extend a line to an unconnected stop. Once all stops are connected, the crew can finish driving with an empty inventory.
4. Spectators see the train, work cards and manifest. After a departure, two or more remaining crew can finish the shift. Falling below two closes the shift with no winners.

### Signal Deck

Match the color or symbol of the top discard. The first player to empty their hand wins the round. The host chooses a target of one, two or three round wins. Draw one card when no card matches, ending your turn. A turn passes after 45 seconds. Each player receives only their private hand and the public table. The last remaining player wins by forfeit.

## Invite friends over the internet behind CGNAT

Install Cloudflare's `cloudflared` on the **host PC**, then open a new terminal where `cloudflared --version` works. Friends need only a browser. A Quick Tunnel creates a temporary public HTTPS hostname without a domain purchase. [Cloudflare downloads](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/) · [Quick Tunnel documentation](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

Stop the local server with Ctrl+C before using the default port for a public game.

```sh
npm run start:public
```

The launcher starts the application on loopback and prints the public address after Cloudflare issues a hostname and the connector registers. Open that address **on the host PC too**, create the party there and share its invite. Keep the terminal open while you play. Ctrl+C closes the tunnel and server. Starting another Quick Tunnel gives you a new address. The earlier `npm run trial:public` command still works.

For a separately managed tunnel, keep it pointing to `http://127.0.0.1:4173` and pass its actual HTTPS origin to `npm start -- --origin https://your-host.example`. The application checks browser origins for admission and live connections. Only the exact configured hostnames are accepted.

## Network trial and route readings

The [two-seat network trial](http://127.0.0.1:4173/trial) remains available at `/trial` on every origin. Open that path before creating a diagnostic room. Existing `?room=` diagnostic invites still work. Move with WASD, the arrow keys or the touch pad. **Test reconnect** briefly drops the connection and attempts to recover the same seat and private card. [Phase 0 results and transport decision](docs/phase-0.md)

1. **LAN baseline.** Find the host PC's LAN IPv4 address. For example, if it is `192.168.1.42`, run the following command. Substitute the actual address. From another device on the same Wi-Fi, open the LAN address. Use a second browser for the other seat. If Windows prompts for firewall access, use the intended private network.
   
   ```sh
   npm start -- --bind 0.0.0.0 --origin http://192.168.1.42:4173
   ```

2. **Outside pair.** Stop the LAN server, start `npm run start:public`, and open the printed HTTPS address on a phone **with Wi-Fi off**. Select **Network trial**. Create a fresh trial room on that phone and share its invite with one friend on another ISP. Leave both seats available to these outside browsers. Use the mobile-data and friend's-ISP relay labels when exporting.
3. **Use the same exercise on each route.** Move both markers for at least 45 seconds. Each player should see the other's marker move and only their own card. Click **Test reconnect** and confirm the same card and seat return. Include a 30-second idle interval. On the phone, briefly interrupt data for 20 seconds, restore it and note how long recovery takes *after* data is usable.
4. **Export before switching networks or reloading.** Select the connection used and press **Download readings** in each browser. Each report covers that tab's current run. Use a fresh run for each route. The JSON includes timing samples summarized as median/p95/max, the peak number of connected seats, whether a peer moved, and whether a same-tab reconnect recovered the same private card. It omits room codes, credentials and card contents.

Browser distributions retain up to 3,600 recent samples per metric. The browser's reconnect timer includes time spent offline and retry backoff. The automated probe's handshake timer starts when the fresh connection is attempted. RTT jitter is the mean absolute change between successive RTT samples. Snapshot gap is the time between received visible frames. An input acknowledgement measures when the client sees the server-applied sequence.

## Automated checks

```sh
npm test
npm run probe -- --seconds 30 --out trial-reports/loopback.json
```

The tests use a local OS pipe for HTTP and WebSocket frames. The default probe starts a temporary TCP server on loopback, joins two independently authenticated clients, moves both markers and deliberately reconnects one seat. The probe inspects actual inbound messages and exports a pair of same-tick snapshots with private values omitted. It closes both seats afterwards.

To measure a running trial, use its URL and label the **probe machine's** route. For a protocol-only check on a machine that disallows loopback TCP, request IPC explicitly.

```sh
npm run probe -- --url http://192.168.1.42:4173 --label lan --seconds 30 --out trial-reports/lan.json
npm run probe -- --ipc --seconds 30 --out trial-reports/local-ipc.json
```

On a host with loopback TCP access, setting `MULTIGAMES_TEST_TRANSPORT=tcp` runs the integration suite over TCP. The suite plays both games with independent sessions, switches games under the same invite, reconnects a player, observes games from a spectator seat and exercises stale turns, host transfer and expiry. Route Crew rules tests complete every three-stop order on both boards using the lean kit and the shortest shift. Signal Deck tests cover all supported player counts and round targets.

For a field check, have two people on separate networks finish and rematch from the same invite. Refresh one player's browser mid-match and verify their name, hand and turn. Open a third browser during play and confirm it can see hand counts while the card faces remain private.

## Source layout

| Location | Responsibility |
| --- | --- |
| `src/server/app.ts`, `src/web/connection.ts` | HTTP admission, session cookies, WebSocket connections and reconnect |
| `src/server/party.ts`, `src/shared/party.ts` | Party membership, host, lobby readiness, match lifecycle, results and per-viewer delivery |
| `src/server/game.ts` | Game metadata, settings validation, legal commands, deadlines, outcomes and viewer projections |
| `src/games/signal-deck/` | Deck and turn rules, default settings, private hand projection, cards and table UI |
| `src/games/route-crew/` | Authored maps, route connectivity, shared work cards, delivery rules and board UI |
| `src/games/knockout-foundry/` | Arena physics, combat, round scoring, input prediction and canvas presentation |
| `src/server/catalog.ts`, `src/web/catalog.ts` | Register a game's authoritative rules and browser presentation at their respective entry points |
| `src/web/party-ui.tsx`, `src/web/play.tsx` | Shared party screens and browser entry |
