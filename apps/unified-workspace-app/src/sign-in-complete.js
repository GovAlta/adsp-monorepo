// Token Handler returns every sign-in here. A hidden frame or the Connect popup reports to the workspace, the core
// sign-in picks the mode and starts the redirect chain, and a chain goes on to the next tenant. Plain script, so the URLs,
// storage keys and cookie check repeat those in src/app/tokenHandler.ts and src/app/tenantConnections.ts.
(function () {
  var CHAIN_KEY = 'adsp-tenant-sign-in';
  var MODE_KEY = 'adsp-tenant-sign-in-mode';
  var MODES = ['frames', 'redirects'];
  var COOKIE_CHECK_TIMEOUT_MS = 3000;
  var TOKEN_HANDLER_PATH = '/token-handler/v1/multi-tenant';
  var CLIENT_PATH = TOKEN_HANDLER_PATH + '/clients/unified-workspace';
  var RETRIED_ERRORS = ['membership_unavailable'];

  function report(win, error) {
    var target = win.opener || win.parent;
    target.postMessage({ type: 'adsp-sign-in', error: error }, win.location.origin);
    if (win.opener) win.close();
  }

  // Records the current tenant's result and returns the next sign-in URL, or null when the chain is done.
  function advance(chain, error) {
    var tenantId = chain.current.tenantId;
    if (RETRIED_ERRORS.indexOf(error) >= 0 && !chain.retried[tenantId]) {
      chain.retried[tenantId] = true;
      return chain.current.url;
    }
    chain.results[tenantId] = error;
    chain.current = chain.queue.shift() || null;
    if (!chain.current) chain.finishedAt = Date.now();
    return chain.current && chain.current.url;
  }

  // The browser keeps showing this page until the next tenant's sign-in loads.
  function showConnecting(win) {
    win.document.getElementById('title').textContent = 'Connecting your tenants';
  }

  function getJson(win, url) {
    return win.fetch(url).then(function (res) {
      if (!res.ok) throw new Error('HTTP error from ' + url);
      return res.json();
    });
  }

  function signInUrl(win, tenantId) {
    return (
      CLIENT_PATH +
      '/auth?tenant=' +
      encodeURIComponent(tenantId) +
      '&callbackUrl=' +
      encodeURIComponent(win.location.origin + CLIENT_PATH + '/callback')
    );
  }

  // Keycloak's check page answers its parent with whether Keycloak's cookies reached it; no answer counts as blocked.
  function checkThirdPartyCookies(win, url) {
    return new Promise(function (resolve) {
      var frame = win.document.createElement('iframe');
      var keycloakOrigin = new URL(url).origin;
      var done = function (supported) {
        win.removeEventListener('message', onMessage);
        clearTimeout(timer);
        frame.remove();
        resolve(supported);
      };
      var onMessage = function (event) {
        if (event.origin === keycloakOrigin && event.source === frame.contentWindow) {
          done(event.data === 'supported');
        }
      };
      var timer = setTimeout(function () {
        done(false);
      }, COOKIE_CHECK_TIMEOUT_MS);
      frame.hidden = true;
      frame.src = url;
      win.addEventListener('message', onMessage);
      win.document.body.appendChild(frame);
    });
  }

  // Frames where the cookie check passes, otherwise redirects; the pick is kept for the tab.
  function signInMode(win, storage, session) {
    var picked = storage.getItem(MODE_KEY);
    if (MODES.indexOf(picked) >= 0) return Promise.resolve(picked);

    var check = session.cookieCheckUrl ? checkThirdPartyCookies(win, session.cookieCheckUrl) : Promise.resolve(false);
    return check.then(function (supported) {
      var mode = supported ? 'frames' : 'redirects';
      storage.setItem(MODE_KEY, mode);
      return mode;
    });
  }

  // Resolves the first sign-in of a new chain, or '/' when there's nothing to connect or the workspace should do it.
  function startChain(win, storage) {
    return getJson(win, '/api/session')
      .then(function (session) {
        return signInMode(win, storage, session);
      })
      .then(function (mode) {
        if (mode !== 'redirects') return null;
        return Promise.all([getJson(win, '/api/tenants?pageSize=1000'), getJson(win, TOKEN_HANDLER_PATH + '/session')]);
      })
      .then(function (found) {
        if (!found) return '/';
        var signedIn = found[1].tenants.map(function (tenant) {
          return tenant.tenantId;
        });
        var entries = (found[0].tenants || [])
          .filter(function (tenant) {
            return tenant.roles && signedIn.indexOf(tenant.id) < 0;
          })
          .map(function (tenant) {
            return { tenantId: tenant.id, url: signInUrl(win, tenant.id) };
          });
        if (!entries.length) return '/';

        var chain = {
          current: entries[0],
          queue: entries.slice(1),
          results: {},
          retried: {},
          startedAt: Date.now(),
        };
        storage.setItem(CHAIN_KEY, JSON.stringify(chain));
        showConnecting(win);
        return chain.current.url;
      })
      .catch(function () {
        return '/';
      })
      .then(function (next) {
        win.location.replace(next);
      });
  }

  function complete(win, storage) {
    var error = new URLSearchParams(win.location.search).get('error');
    if (win.opener || win.parent !== win) {
      report(win, error);
      return;
    }

    var chain = JSON.parse(storage.getItem(CHAIN_KEY) || 'null');
    if (!chain || !chain.current) {
      if (error) {
        win.location.replace('/?auth_error=' + encodeURIComponent(error));
        return;
      }
      // The core sign-in: connecting starts here, so the workspace doesn't load and show before the chain.
      return startChain(win, storage);
    }

    var next = advance(chain, error);
    storage.setItem(CHAIN_KEY, JSON.stringify(chain));
    if (next) showConnecting(win);
    win.location.replace(next || '/');
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { complete: complete };
  } else {
    complete(window, window.sessionStorage);
  }
})();
