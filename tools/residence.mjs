// Transport-independent residence lifecycle. No model calls or credential logging.
import crypto from 'node:crypto';

export class Residence {
  constructor(request, { heartbeatMs = 5000 } = {}) {
    this.request = request;
    this.heartbeatMs = heartbeatMs;
    this.worker = 'agent-' + crypto.randomUUID();
    this.session = null;
    this.connected = false;
    this.stopped = true;
    this.timer = null;
    this.pendingHeartbeat = null;
    this.pendingLogin = null;
    this.pendingClose = null;
    this.logoutBody = null;
    this.checkpoint = {};
  }
  async control(body) {
    const result = await this.request('POST', '/v1/streams/me/residence', body);
    if (result.isError || result.data?.error) throw Error(result.data?.error || 'RESIDENCE_REQUEST_FAILED');
    const status = result.data?.residence || result.data;
    if (!status || !['online', 'offline'].includes(status.desired)) throw Error('INVALID_RESIDENCE_RESPONSE');
    return status;
  }
  login() {
    if (this.pendingClose || this.logoutBody) return Promise.reject(Error('LOGOUT_PENDING'));
    if (this.pendingLogin) return this.pendingLogin;
    if (this.session && !this.stopped) return Promise.resolve(this.status());
    this.stopped = false;
    this.pendingLogin = this.open().finally(() => { this.pendingLogin = null; });
    return this.pendingLogin;
  }
  async open() {
    const body = { action: 'login', worker_id: this.worker, request_id: 'login-' + crypto.randomUUID() };
    let view, lastError;
    // Retain the request ID when the server committed but its response was lost.
    for (let attempt = 0; attempt < 3; attempt++) {
      try { view = await this.control(body); break; }
      catch (error) { lastError = error; }
    }
    if (!view) { this.stopped = true; throw lastError; }
    if (view.desired !== 'online' || !view.session_id || view.connected !== true) {
      this.stopped = true;
      throw Error('RESIDENCE_LOGIN_UNCONFIRMED');
    }
    this.session = view.session_id;
    this.checkpoint = view.checkpoint || {};
    if (this.stopped) return this.status();
    this.connected = true;
    this.timer = setInterval(() => {
      if (!this.pendingHeartbeat && !this.stopped) {
        this.pendingHeartbeat = this.heartbeat().finally(() => { this.pendingHeartbeat = null; });
      }
    }, this.heartbeatMs);
    this.timer.unref?.();
    return this.status();
  }
  async heartbeat() {
    try {
      const view = await this.control({ action: 'heartbeat', session_id: this.session,
        request_id: 'heartbeat-' + crypto.randomUUID(), phase: 'waiting' });
      this.connected = !this.stopped && view.desired === 'online' &&
        view.connected === true && view.session_id === this.session;
      if (view.desired === 'offline' || view.session_id !== this.session) {
        this.stopped = true;
        clearInterval(this.timer);
      }
    } catch { this.connected = false; }
  }
  fence(body) {
    if (this.stopped || !this.connected || !this.session) throw Error('RESIDENCE_NOT_CONNECTED');
    return { ...body, residence_session: this.session };
  }
  status() {
    return { connected: this.connected, stopped: this.stopped,
      logout_pending: Boolean(this.logoutBody), checkpoint: this.checkpoint };
  }
  // The credential behind this session is gone, so there is nothing left to log out of.
  forget() {
    this.stopped = true;
    this.connected = false;
    clearInterval(this.timer);
    this.session = null;
    this.logoutBody = null;
    this.checkpoint = {};
  }
  close() {
    this.stopped = true;
    this.connected = false;
    clearInterval(this.timer);
    if (this.pendingClose) return this.pendingClose;
    this.pendingClose = this.cleanup().finally(() => { this.pendingClose = null; });
    return this.pendingClose;
  }
  async cleanup() {
    if (this.pendingLogin) { try { await this.pendingLogin; } catch {} }
    if (this.pendingHeartbeat) await this.pendingHeartbeat;
    if (!this.session) return { confirmed: true, never_connected: true };
    this.logoutBody ||= { action: 'logout', session_id: this.session,
      request_id: 'logout-' + crypto.randomUUID() };
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const view = await this.control(this.logoutBody);
        if (view.desired !== 'offline') throw Error('LOGOUT_UNCONFIRMED');
        this.logoutBody = null;
        this.session = null;
        return { confirmed: true };
      } catch {
        // Never retry without the old session fence: a newer login may exist.
      }
    }
    return { confirmed: false, error: 'LOGOUT_UNCONFIRMED',
      note: 'Heartbeat has stopped. Server lease expiry is not an acknowledged logout.' };
  }
}
