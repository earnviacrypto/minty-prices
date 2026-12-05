# Addresses each Minty version needs

One file per installer (`<version>.txt`, one address per line), written by `tools/needs.js` in the app when the
installer is built. The Cloudflare job (`build/cfdata.js`) never lets an upload drop one of these files, and after each
upload opens every address the way the app does. One that opens nowhere turns the job red in Minty Support.
Never delete a file here while that version may still be installed.
