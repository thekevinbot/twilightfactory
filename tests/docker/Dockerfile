FROM node:24-trixie-slim
# libfaketime lets a spec speed up the clock of the tf it starts, through LD_PRELOAD, instead of waiting real seconds (#3656).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl dbus-user-session fd-find g++ gh git just libfaketime make python3 ripgrep systemd \
  && ln -s /usr/bin/fdfind /usr/local/bin/fd \
  && rm -rf /var/lib/apt/lists/*
COPY test-ca.crt /usr/local/share/ca-certificates/tf-test.crt
RUN update-ca-certificates
ENV NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/tf-test.crt
ENV PNPM_HOME=/opt/pnpm
ENV COREPACK_HOME=/opt/corepack
ENV PATH=$PNPM_HOME/bin:$PNPM_HOME:$PATH
ENV HOME=/tmp/home
RUN corepack enable \
  && corepack install --global pnpm@12.16.1 \
  && mkdir -p /tmp/warm && cd /tmp/warm && echo '{"scripts":{"warm":"true"}}' > package.json && pnpm run warm \
  && rm -rf /tmp/warm \
  && chmod -R a+rX /opt/corepack
# tf's own commits and rebases, as in DELIVER and the review site's mark, need an identity, as they have on a real machine.
RUN git config --system user.name tf && git config --system user.email tf@example.com
# corepack made Node's default compile cache as root above; specs run as the host user.
RUN chmod -R a+rwX /tmp/node-compile-cache
# The review site's browser specs (#1513). Keep the version equal to playwright-core in the root package.json:
# each release drives only its own browser build.
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
RUN HOME=/root pnpm dlx playwright-core@1.65.2 install --with-deps --only-shell chromium \
  && rm -rf /var/lib/apt/lists/* /root/.cache /root/.local \
  && chmod -R a+rX /opt/ms-playwright
# Last, so a Claude Code bump rebuilds only these layers.
RUN pnpm add -g @anthropic-ai/claude-code@2.1.334 --allow-build=@anthropic-ai/claude-code \
  && chmod -R a+rX /opt/pnpm \
  && chmod -R a+rwX /tmp/node-compile-cache
# Claude Code starts at its prompt: no first-run screens, and the specs' repos under /tmp already trusted.
# The auto mode notice grew mid-test and pushed the pane off screen (#3604).
RUN mkdir -p /tmp/home \
  && echo '{"hasCompletedOnboarding":true,"hasSeenAutoDefaultNotice":true,"theme":"dark","projects":{"/tmp":{"hasTrustDialogAccepted":true}}}' > /tmp/home/.claude.json \
  && chmod 666 /tmp/home/.claude.json
# The mod starts tf's loop under systemd; each run gets a user manager of its own (entrypoint.sh).
COPY entrypoint.sh /usr/local/bin/tests-entrypoint
ENTRYPOINT ["/usr/local/bin/tests-entrypoint"]
