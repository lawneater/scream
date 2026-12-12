"""Install link for a signed IPA (no PC, no Sideloadly on the other phone).

iPhones install over the air from an itms-services:// link that points at a manifest.plist on HTTPS.
This builds dist-ota/: the signed IPA, its manifest, and a one-button install page.
Bundle id and version are read from the signed IPA itself: Feather may have changed them when signing.

Run: python ota.py builds/Scream-signed.ipa https://<project>.pages.dev
Then: npx wrangler pages deploy dist-ota --project-name <project> --branch main
"""
import html
import pathlib
import plistlib
import re
import shutil
import sys
import zipfile

ROOT = pathlib.Path(__file__).parent


def app_info(ipa):
    with zipfile.ZipFile(ipa) as z:
        name = next(n for n in z.namelist() if re.fullmatch(r'Payload/[^/]+\.app/Info\.plist', n))
        return plistlib.loads(z.read(name))  # handles binary and XML plists


def build(ipa, base_url, out=ROOT / 'dist-ota'):
    base_url = base_url.rstrip('/')
    assert base_url.startswith('https://'), 'iPhones only install over HTTPS'
    info = app_info(ipa)
    bundle_id, version = info['CFBundleIdentifier'], info.get('CFBundleShortVersionString', '1.0')
    title = info.get('CFBundleDisplayName') or info.get('CFBundleName') or 'Scream'

    shutil.rmtree(out, ignore_errors=True)
    (out / 'web-icons').mkdir(parents=True)
    shutil.copy(ipa, out / 'Scream.ipa')
    for icon in ('apple-touch-icon.png', 'icon-512.png'):
        shutil.copy(ROOT / 'web-icons' / icon, out / 'web-icons' / icon)

    manifest = {'items': [{
        'assets': [
            {'kind': 'software-package', 'url': f'{base_url}/Scream.ipa'},
            {'kind': 'display-image', 'url': f'{base_url}/web-icons/apple-touch-icon.png'},
            {'kind': 'full-size-image', 'url': f'{base_url}/web-icons/icon-512.png'},
        ],
        'metadata': {'bundle-identifier': bundle_id, 'bundle-version': version, 'kind': 'software', 'title': title},
    }]}
    (out / 'manifest.plist').write_bytes(plistlib.dumps(manifest))

    link = f'itms-services://?action=download-manifest&url={base_url}/manifest.plist'
    (out / 'index.html').write_text(PAGE.replace('{{LINK}}', html.escape(link)).replace('{{VERSION}}', html.escape(version)), encoding='utf-8')
    # the IPA must not be cached forever by Cloudflare's edge, or phones keep getting an old build
    (out / '_headers').write_text('/Scream.ipa\n  Cache-Control: no-cache\n/manifest.plist\n  Cache-Control: no-cache\n')
    return bundle_id, version


PAGE = '''<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="robots" content="noindex">
<title>Install Scream</title>
<link rel="apple-touch-icon" href="web-icons/apple-touch-icon.png">
<style>
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: #15121f; color: #efeaf8;
         font: 16px/1.5 system-ui, -apple-system, sans-serif; padding: 24px; box-sizing: border-box; }
  main { max-width: 420px; }
  img { width: 96px; height: 96px; border-radius: 22px; }
  h1 { font-size: 32px; margin: 16px 0 4px; letter-spacing: -.02em; }
  .version { color: #a39cbb; margin: 0 0 20px; }
  a.install { display: block; text-align: center; padding: 14px; border-radius: 14px; background: #ffb84d; color: #2b1a00;
              font-weight: 700; font-size: 18px; text-decoration: none; }
  ol { color: #cfc8de; padding-left: 20px; }
  li { margin: 6px 0; }
</style>
<main>
  <img src="web-icons/apple-touch-icon.png" alt="">
  <h1>Scream</h1>
  <p class="version">Version {{VERSION}}</p>
  <a class="install" href="{{LINK}}">Install on this iPhone</a>
  <ol>
    <li>Open this page in Safari and tap Install. Other browsers can't install apps.</li>
    <li>Confirm with Install, then go to your home screen and wait for the icon.</li>
    <li>If it says "Untrusted Developer": Settings → General → VPN &amp; Device Management → trust the developer.</li>
    <li>On iOS 16 or later, if it asks for Developer Mode: Settings → Privacy &amp; Security → Developer Mode → on, then restart.</li>
  </ol>
</main>
</html>
'''

if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    bid, ver = build(pathlib.Path(sys.argv[1]), sys.argv[2])
    print(f'dist-ota ready: {bid} {ver}')
