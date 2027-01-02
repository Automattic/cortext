# Hosting Cortext with Docker

One file gives you a Cortext of your own: WordPress, the plugin, a database and, if you want it, https. You can run it on your computer or on a server with a domain.

Cortext is an early beta. Don't make it the only home for important work yet, and [keep backups](#back-up).

## Requirements

-   [Docker](https://docs.docker.com/get-started/get-docker/) with Compose 2.23.1 or newer. `docker compose version` tells you which one you have.
-   About 2 GB of free disk, plus room for your files and backups.
-   Around 300 MB of free memory for a small site. Big imports need more.

To put it online, you also need a server and a domain that points to it, with ports 80 and 443 open.

## On your computer

Make a folder for it and download the file:

```sh
mkdir cortext && cd cortext
curl -O https://raw.githubusercontent.com/Automattic/cortext/main/docker/docker-compose.yml
docker compose up -d
```

The first start downloads everything, so give it a few minutes. Then ask for your password:

```sh
docker compose exec cortext new-password
```

It shows the address, the user and a new password. Save the password now, because it isn't shown again. Open http://localhost:8080, sign in, and Cortext opens.

Only your computer can reach this address. If another program already uses port 8080, save a line like `PORT=8090` in a file called `.env`, in the same folder, and run `docker compose up -d` again.

## On a server

1.  Point your domain, such as `cortext.example.com`, to the server's IP address.
2.  On the server, make a folder and download the file, as above, but don't start it yet.
3.  In the same folder, save a file called `.env` with your domain and email:

    ```sh
    DOMAIN=cortext.example.com
    EMAIL=you@example.com
    COMPOSE_PROFILES=https
    ```

4.  Run `docker compose up -d`, then `docker compose exec cortext new-password`.

Open your domain and sign in. [Caddy](https://caddyserver.com) gets the https certificate the first time and renews it from then on.

### If the server already has a proxy

Leave out the `COMPOSE_PROFILES` line, and point your proxy to `http://127.0.0.1:8080`. It has to handle https and pass on the original `Host` header. If the proxy runs in a container of its own, `127.0.0.1` is that container, so connect it to the `cortext_default` network and use `http://wordpress:80` instead.

## Who can see it

Everything starts private. Nobody can register, and search engines are asked to stay away. A document is public only when you publish it.

To let search engines in, go to Settings, Reading in WordPress and uncheck "Discourage search engines from indexing this site". To share Cortext with someone, add them in Users, Add User. Email doesn't work yet (see [Email](#email)), so give them their password yourself.

## Back up

```sh
docker compose exec -T cortext backup > backup.tar.gz
```

The backup has everything: documents, files, users and settings. It also has the site's secret keys, so keep it private, and keep a copy somewhere other than the server.

To go back to it:

```sh
docker compose exec -T cortext restore < backup.tar.gz
```

Restoring replaces what's on the site with what's in the backup. If it gets cut off, run it again.

On Windows, run these two in Command Prompt. PowerShell can damage the file.

## Move to another server

Back up the old one. On the new one, follow the steps in [On a server](#on-a-server), then restore the backup there. Passwords stay the same, and if the domain is different, links and images change to the new one.

To change the domain without moving, edit `.env` and run `docker compose up -d`.

## Update

Back up first.

-   **Cortext:** in WordPress, go to Plugins and choose "update now" when there's a new version.
-   **WordPress:** it's set to update itself. You can also do it from Dashboard, Updates.
-   **The rest** (PHP, the database and Caddy): run `docker compose pull`, then `docker compose up -d`.

Updating the last group doesn't change your WordPress version, and it keeps the plugins and themes you've installed.

## Email

The site can't send email until you connect it to an email service, so password resets, invitations and notifications don't arrive. An SMTP plugin from the WordPress directory takes care of it, with the details your email provider gives you.

If you forget your password, `docker compose exec cortext new-password` makes another one. For someone else's, add their username at the end.

## Large files and imports

Uploads can be up to 256 MB, and each request can use up to 256 MB of memory. To change them, add these lines to `.env` and run `docker compose up -d`:

```sh
UPLOAD_SIZE=1G
MEMORY=512M
```

## Stop or remove it

`docker compose down` stops Cortext and keeps your content. `docker compose up -d` brings it back.

Your content is in Docker's volumes, so deleting the folder doesn't delete it. This does, for good:

```sh
docker compose down -v
```

## If something doesn't work

`docker compose logs` shows what each part is doing. If the certificate doesn't arrive, check that the domain points to the server and that ports 80 and 443 are open, then look at `docker compose logs https`.
