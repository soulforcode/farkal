# FarkAl

Compares two versions of the same program on two computers and transfers only the files that differ or are missing.
Files are never uploaded to a server; they go directly from browser to browser. No account needed.

**Site:** https://soulforcode.github.io/farkal/

[Türkçe README](README.tr.md)

Languages: English, Turkish, Italian, Spanish, French, German, Portuguese. The site opens in your browser's language,
and you can change it at the top right. The two sides can use different languages.

## How to use

**You have the new version (sender):**

1. Press "Start as sender" and choose the program's folder.
2. When it is ready, send the link or the code to the other person.
3. Keep the page open until they are done.

**You have the old version (receiver):**

1. Open the link you received and choose your own folder.
2. Press "Connect and compare". Changed files, new files and files that only you have are listed.
3. Select what you want, download it, then save the ZIP package.
4. Extract the whole ZIP, close the program, open `INSTALL.cmd` and choose your old folder.

`INSTALL.cmd` checks the files, copies the old ones to `_farkal-backup` inside the folder and puts the new ones in place.
It does not delete anything, and if something fails halfway it puts everything back. If the folder is in `Program Files`,
right-click `INSTALL.cmd` and choose "Run as administrator".

If the update has no DLLs, Chrome and Edge also show a "Put into folder" button, and the ZIP is not needed.

> DLL and EXE files can run programs on your computer. Only take them from someone you trust.
> The check shows that a file was not damaged on the way, not that it is harmless.

## Good to know

- **Why a ZIP?** Chrome and Edge do not let sites write DLLs into a folder, and they block `Program Files` and `AppData`
  completely.
- **Some networks will not connect.** Some company, school and mobile networks block direct connections. There is no
  server to pass the files along (TURN), so try another network in that case.
- **Disk space:** Files first go to the browser's temporary storage. Together with the ZIP, its extracted copy and the
  backup, you briefly need a few times the downloaded size.
- **A DLL in use** cannot be replaced. `INSTALL.cmd` notices this first, names the file and changes nothing.
- **Windows warnings:** Windows may warn about files from the internet. If your antivirus removes a file, the
  installation stops.

## Who sees what

| Who | What they see |
| --- | --- |
| The other person | Your IP address, and the names and contents of the shared files |
| Pairing relays (7 public Nostr servers, `src/relays.ts`) | Your IP address, when you connect, and short encrypted messages. Not the code, file names or files |
| STUN (Cloudflare, Google) | Your IP address |
| The site's host (GitHub Pages) | Your IP address and that the page was opened. The code is in the `#` part of the address, which is not sent |

If the relays do not work, the "connect by hand" section on both pages connects without any relay.

## Development

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # dist/ can be hosted anywhere static (https required)
npm test           # unit tests, plus the installer script on Windows
npm run test:e2e   # two real Chrome tabs; BROWSER=msedge for Edge
node e2e/live.mjs  # over the real public relays (build first)
```

- `src/core`: comparison, path checks, code and ZIP
- `src/net`: pairing, WebRTC connection and chunked transfer
- `src/fs`: reading folders, hashing, temporary storage, writing to a folder
- `src/install`: the installer script that goes into the ZIP
- `src/i18n`: languages. To add one, translate `tr.ts` and add it to the list in `index.ts`; the compiler reports missing texts
