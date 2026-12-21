import React, { useState } from "react";
import { BookOpen, LogIn, UserPlus } from "lucide-react";
import { loginAccount, registerAccount } from "../api";

interface AuthScreenProps {
  onAuthenticated: () => Promise<void>;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      if (mode === "register") {
        await registerAccount({
          email: email.trim(),
          display_name: displayName.trim(),
          password,
        });
      } else {
        await loginAccount({
          email: email.trim(),
          password,
        });
      }
      await onAuthenticated();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Authentication failed."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-brand">
          <BookOpen size={24} className="brand-icon" />
          <h1>PaperDesk</h1>
          <span className="version-tag">v1.0</span>
        </div>

        <p className="auth-tagline">
          Side-by-side PDF study, multi-color equation highlighting, LaTeX OCR &amp;
          Typst PDF export.
        </p>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            className={mode === "login" ? "active" : ""}
            onClick={() => {
              setMode("login");
              setError(null);
            }}
          >
            <LogIn size={13} />
            <span>Sign In</span>
          </button>
          <button
            type="button"
            className={mode === "register" ? "active" : ""}
            onClick={() => {
              setMode("register");
              setError(null);
            }}
          >
            <UserPlus size={13} />
            <span>Create Account</span>
          </button>
        </div>

        {error && <div className="auth-error">{error}</div>}

        <form className="auth-form" onSubmit={handleSubmit}>
          {mode === "register" && (
            <label>
              <span>Name</span>
              <input
                type="text"
                required
                maxLength={80}
                placeholder="Your name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </label>
          )}

          <label>
            <span>Email</span>
            <input
              type="email"
              required
              maxLength={254}
              placeholder="you@university.edu"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>

          <label>
            <span>Password</span>
            <input
              type="password"
              required
              minLength={8}
              placeholder={
                mode === "register" ? "At least 8 characters" : "Enter password"
              }
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          <button
            type="submit"
            className="btn-primary auth-submit-btn"
            disabled={isSubmitting}
          >
            {isSubmitting
              ? "Please wait..."
              : mode === "login"
                ? "Sign In to Workspace"
                : "Create Account"}
          </button>
        </form>
      </div>
    </div>
  );
};
