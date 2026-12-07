# Deploying goldset on a server

goldset runs as one small Docker container on any Linux host you can reach with ssh. It listens on `127.0.0.1` only, so you put HTTPS in front of it: a Tailscale Service, or your own reverse proxy. Devices need HTTPS for the PWA to install.

## Once

1. **Profile.** Copy `.goldset-deploy.example` to `.goldset-deploy` in the repo root and fill it in: the ssh alias, the root directory, a free port, the HTTPS URL, and the UID/GID that owns the root (`id` on the server).
2. **Directories.** On the server: `mkdir -p $ROOT/tasks $ROOT/labels $ROOT/app`, owned by the deploy account.
3. **Root helper**, only if Docker needs root there. Copy `deploy/deploy-goldset` to the server and install it from the deploy account:

   ```sh
   ssh server 'cat > /tmp/deploy-goldset' < deploy/deploy-goldset
   ssh -t server 'sudo sh /tmp/deploy-goldset --install /path/to/goldset && rm /tmp/deploy-goldset'
   ```

   This installs `/usr/local/sbin/deploy-goldset` and a sudoers rule that lets the deploy account run that one file without a password. The root must end in `/goldset`. Without `--install ROOT`, the helper uses `/volume1/docker/goldset` when `/volume1` exists, and `/srv/goldset` otherwise.
   If the deploy account can run Docker itself, set `GOLDSET_HELPER` to a script of your own that takes the same operations.
4. **HTTPS with a Tailscale Service** (Tailscale 1.86 or later, with the server as a tagged node). This gives goldset its own hostname and its own 443, so it can't collide with other apps on the host:
   - admin console → **Services** → **Define a Service**: name `goldset`, port `443`;
   - **Access controls**: grant `autogroup:member` → `svc:goldset`, port 443;
   - after the first deploy: `ssh server sudo -n deploy-goldset configure-https <port>`. It adds only the `svc:goldset` mapping and never resets Serve;
   - approve the server as the service's host on the **Services** page.

   Order matters: define the service in the console **before** running `configure-https`. A host that advertised the service earlier never shows up under it. To fix that, run `sudo tailscale serve clear svc:goldset` on the server (it removes only goldset's mapping) and then `configure-https` again.

## Every time

```sh
bin/goldset deploy        # rsync server/ web/ deploy/ → ROOT/app, rebuild, wait for /health
bin/goldset logs          # the container's recent log
ssh server sudo -n deploy-goldset status
```

Labels live in `ROOT/labels/` on the host and survive rebuilds. Back them up with `bin/goldset pull --all --to <dir>`.
