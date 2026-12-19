import { useState } from "react";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { ApiError } from "../components/ApiState.jsx";
import { useAuth } from "../context/useAuth.js";
import api, { getApiError, getPayload } from "../services/api.js";

const modes = {
  login: { heading: "Welcome back", description: "Sign in to your organization's knowledge workspace.", button: "Sign in" },
  register: { heading: "Create your account", description: "Set up an account to start using TrustRAG.", button: "Create account" },
  forgot: { heading: "Reset your password", description: "Enter your account email and we’ll send a reset link if it matches an active account.", button: "Send reset link" },
  reset: { heading: "Choose a new password", description: "Set a new password for your TrustRAG account.", button: "Update password" },
};

function AuthPage({ mode }) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resetComplete, setResetComplete] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = useParams();
  const { user, loading: authLoading, establishSession } = useAuth();
  const config = modes[mode];

  if (authLoading) {
    return <main className="auth-page"><div className="auth-form-panel">Checking your session…</div></main>;
  }

  if (user && (mode === "login" || mode === "register")) {
    return <Navigate to="/" replace />;
  }

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    setError("");
    setNotice("");

    if (mode === "reset" && !token) {
      setError("This reset link is invalid or expired. Request a new one.");
      return;
    }

    if (mode === "reset" && payload.password !== payload.confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    const endpoints = {
      login: "/auth/login",
      register: "/auth/register",
    };

    setSubmitting(true);

    try {
      if (mode === "forgot") {
        const response = await api.post("/auth/forgot-password", {
          email: payload.email,
        });
        setNotice(getPayload(response).message);
        return;
      }

      if (mode === "reset") {
        const response = await api.post("/auth/reset-password", {
          token,
          password: payload.password,
        });
        setNotice(getPayload(response).message);
        setResetComplete(true);
        return;
      }

      const response = await api.post(endpoints[mode], payload);
      const result = getPayload(response);
      establishSession(result.user);
      navigate(location.state?.from?.pathname || "/", { replace: true });
    } catch (requestError) {
      setError(getApiError(requestError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-brand-panel">
        <Link className="brand auth-brand" to="/"><span className="brand-mark">T</span><span>Trust<span className="brand-accent">RAG</span></span></Link>
        <div className="auth-pitch"><span className="auth-symbol">✳</span><p className="eyebrow">SECURE ENTERPRISE KNOWLEDGE</p><h1>Answers you can trace back to evidence.</h1><p>Search your organization's knowledge with access controls and source citations built in.</p></div>
        <p className="auth-footnote">Private by design · Evidence first</p>
      </section>
      <section className="auth-form-panel">
        <Link className="back-home" to="/">← Back to workspace</Link>
        <div className="auth-form-wrap">
          <p className="eyebrow">TRUSTRAG ACCOUNT</p><h2>{config.heading}</h2><p className="auth-description">{config.description}</p>
          {error && <ApiError message={error} />}
          {notice && <div className="notice notice-success" role="status">{notice}</div>}
          {(mode === "forgot" || mode === "reset") ? (
            mode === "reset" && !token ? (
              <div className="notice notice-error" role="alert">
                This reset link is invalid or expired. <Link to="/forgot-password">Request a new link</Link>.
              </div>
            ) : resetComplete ? (
              null
            ) : (
              <form className="form-stack" onSubmit={submit}>
                {mode === "forgot" ? (
                  <label>Email address<input name="email" type="email" autoComplete="email" maxLength="254" required /></label>
                ) : (
                  <>
                    <label>New password<input name="password" type="password" autoComplete="new-password" minLength="12" maxLength="72" required /><small className="field-hint">Use at least 12 characters.</small></label>
                    <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" minLength="12" maxLength="72" required /></label>
                  </>
                )}
                <button className="button button-primary auth-submit" type="submit" disabled={submitting}>{submitting ? "Please wait…" : config.button}</button>
              </form>
            )
          ) : (
            <form className="form-stack" onSubmit={submit}>
              {mode === "register" && <>
                <label>Full name<input name="name" autoComplete="name" minLength="2" maxLength="120" required /></label>
                <label>Organization name<input name="organizationName" autoComplete="organization" minLength="2" maxLength="160" required /></label>
              </>}
              <label>Email address<input name="email" type="email" autoComplete="email" maxLength="254" required /></label>
              <label>Password<input name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "register" ? "12" : undefined} required /><small className="field-hint">{mode === "register" ? "Use at least 12 characters." : ""}</small></label>
              <button className="button button-primary auth-submit" type="submit" disabled={submitting}>{submitting ? "Please wait…" : config.button}</button>
            </form>
          )}
          <div className="auth-links">
            {mode === "login" && <><Link to="/forgot-password">Forgot password?</Link><p>New to TrustRAG? <Link to="/register">Create an account</Link></p></>}
            {mode === "register" && <p>Already have an account? <Link to="/login">Sign in</Link></p>}
            {(mode === "forgot" || mode === "reset") && <p><Link to="/login">Return to sign in</Link></p>}
          </div>
        </div>
      </section>
    </main>
  );
}

export default AuthPage;
