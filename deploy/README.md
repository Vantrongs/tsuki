# Tsuki + Webtor

## English

1. Build Tsuki with Bun from the repository root. Start the optional stack from that same directory.

   ```sh
   bun install --frozen-lockfile
   bun run build
   read -rs WEBTOR_ADMIN_PASSWORD
   export WEBTOR_ADMIN_PASSWORD
   docker compose -f deploy/docker-compose.yml up -d
   docker compose -f deploy/docker-compose.yml cp caddy:/data/caddy/pki/authorities/local/root.crt ./tsuki-local.crt
   ```

2. Trust the public certificate from your own Caddy instance in your browser. Sign in on the [Webtor login page](https://localhost/login). In your [profile](https://localhost/profile), copy your API key or create one if needed. In [Tsuki Settings](https://localhost/#/settings), enter `https://localhost` as the Webtor URL, the API key and `https://localhost/plugins/catalog.json` as the catalog. Leave the CORS proxy blank.
3. Install a source in Extensions. The example entries contain browser-ready ES modules. Nyaa uses `/nyaa?page=rss&c=1_2&m=1`. Caddy fetches RSS from the fixed upstream on the server. Direct browser requests to nyaa.si still depend on its CORS policy. Kodik requires a separate token.
4. Optional Torznab setup — uncomment Prowlarr and its volume in Compose and both Prowlarr routes in Caddy. The search route maps `/torznab` to the indexer API. The download route forwards `/<indexer-id>/download` and its subpaths unchanged. Configure the indexer at `http://localhost:9696`, replace `1` in the search route with its ID, then set the extension endpoint to `https://localhost/torznab` and save its API key. Keep the global proxy blank so it never receives the key.

The page, API and HLS share one HTTPS origin. The browser never frames an HTTP player or contacts a separate LAN host for these requests. A GitHub Pages client remains cross-origin. Set `PAGES_ORIGIN` to its exact HTTPS origin without a path. CORS preflights cannot override browser local network permissions.

By default only loopback is published. For a different host, set `TSUKI_HOST` to its DNS name, adjust `BIND_IP`, arrange TLS and access control, and replace `https://localhost` in the example catalog before starting. Keep the service private. To stop it while retaining data, run `docker compose -f deploy/docker-compose.yml down`.

The `secrets` volume keeps Webtor’s [private tracker key](https://github.com/webtor-io/self-hosted#private-torrents) in `/etc/webtor/secrets/private-trackers.env` across `docker compose down` and image upgrades. Back up this volume securely. If upgrading an existing deployment without the volume, preserve its key **before** replacing the container. Losing the key makes existing tracker records unreadable.

To pin the key explicitly, add `PRIVATE_TRACKERS_KEY: ${PRIVATE_TRACKERS_KEY:?Set the saved Webtor key}` to the Webtor service’s `environment` and export the same value at every deployment. For a new instance, generate it once with `PRIVATE_TRACKERS_KEY=$(openssl rand -hex 32)` and store it securely.

## Русский

1. Выполните команды выше из корня проекта. Введите пароль администратора Webtor после команды `read`. Добавьте в доверенные сертификаты браузера только корневой сертификат своего Caddy.
2. Войдите в Webtor на [странице входа](https://localhost/login). В [профиле](https://localhost/profile) скопируйте ключ API или создайте его, если ключа ещё нет. В [настройках Tsuki](https://localhost/#/settings) укажите адрес Webtor `https://localhost`, ключ и каталог `https://localhost/plugins/catalog.json`. Поле CORS-прокси оставьте пустым.
3. Установите расширение. Caddy получает RSS с nyaa.si через маршрут `/nyaa?page=rss&c=1_2&m=1`. При прямом запросе к nyaa.si всё ещё действует CORS. Для Kodik нужен отдельный токен.
4. Для Torznab раскомментируйте сервис и том Prowlarr в Compose и оба маршрута Prowlarr в Caddy. Маршрут поиска направляет `/torznab` к API индексатора. Маршрут загрузки передаёт `/<id-индексатора>/download` и вложенные пути без изменений. Настройте индексатор на `http://localhost:9696`, замените `1` в маршруте поиска на его ID. В расширении сохраните адрес `https://localhost/torznab` и ключ API. Не передавайте ключ стороннему прокси.

Страница, API и HLS используют один HTTPS-адрес. Браузеру не нужны HTTP-фрейм и запросы к другому узлу локальной сети. Для GitHub Pages задайте `PAGES_ORIGIN` без пути. Браузер всё равно может запросить доступ к локальной сети. По умолчанию порты доступны только на этом компьютере.

Том `secrets` сохраняет [ключ приватных трекеров](https://github.com/webtor-io/self-hosted#private-torrents) в `/etc/webtor/secrets/private-trackers.env` при `docker compose down` и обновлении образа. Храните резервную копию тома в защищённом месте. Если том ещё не подключён, сохраните текущий ключ **до** замены контейнера. Без него прежние записи не прочитать.

Чтобы задать ключ явно, добавьте `PRIVATE_TRACKERS_KEY: ${PRIVATE_TRACKERS_KEY:?Set the saved Webtor key}` в `environment` сервиса Webtor и экспортируйте одно и то же значение при каждом запуске. Для нового сервера создайте ключ один раз командой `PRIVATE_TRACKERS_KEY=$(openssl rand -hex 32)` и сохраните его в защищённом месте.

[Webtor configuration and API keys](https://github.com/webtor-io/self-hosted#api-access) · [Caddy local HTTPS](https://caddyserver.com/docs/automatic-https#local-https)
