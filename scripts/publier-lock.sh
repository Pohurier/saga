#!/usr/bin/env bash
# Upload package-lock.json as a release asset and update package-lock.sha256 for the CI workflow
# To run after each change of dependencies, then commit package-lock.sha256
set -euo pipefail

depot="${1:-Pohurier/saga}"
cd "$(dirname "$0")/.."

if [ ! -f package-lock.json ]
then
    echo "publier-lock : package-lock.json absent, lance d'abord npm install" >&2
    exit 1
fi

empreinte=$(sha256sum package-lock.json | cut -d' ' -f1)
etiquette="lock-${empreinte:0:12}"

# Skip upload if this lock fingerprint already has a release
if gh release view "$etiquette" --repo "$depot" > /dev/null 2>&1
then
    # A release whose upload was cut leaves the workflow nothing to download
    if gh release view "$etiquette" --repo "$depot" --json assets --jq '.assets[].name' | grep -qx package-lock.json
    then
        echo "publier-lock : $etiquette existe déjà sur $depot"
    else
        gh release upload "$etiquette" package-lock.json --repo "$depot"
        echo "publier-lock : package-lock.json ajouté à $etiquette, qui ne le contenait pas"
    fi
else
    gh release create "$etiquette" package-lock.json --repo "$depot" --target main \
        --title "Dépendances $etiquette" \
        --notes "Lockfile npm du build, vérifié par le workflow contre package-lock.sha256."
    echo "publier-lock : $etiquette publiée sur $depot"
fi

echo "$empreinte  package-lock.json" > package-lock.sha256
echo "publier-lock : package-lock.sha256 à committer ($empreinte)"
