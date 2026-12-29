import nodemailer from "nodemailer";

const SIGNUP_EMAIL_SUBJECT = "Welcome to DATASORT - Secure Workspace Credentials";

function getEmailConfig() {
  const user = process.env.EMAIL_USER?.trim();
  const pass = process.env.EMAIL_PASS?.trim();
  const customFrom = process.env.EMAIL_FROM?.trim();

  if (!user || !pass) {
    return {
      ok: false,
      errorCode: "EMAIL_NOT_CONFIGURED",
      userMessage: "Email service is not configured on the server.",
    };
  }

  return {
    ok: true,
    user,
    pass,
    // Gmail restricts sending as an arbitrary unverified address; keep sender aligned with EMAIL_USER unless EMAIL_FROM is explicitly verified.
    from: customFrom || `"DATASORT Operations" <${user}>`,
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildCredentialsEmailHtml({ name, loginId, rawPassword }) {
  const safeName = escapeHtml(name);
  const safeLoginId = escapeHtml(loginId);
  const safePassword = escapeHtml(rawPassword);
  return `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
      <div style="background-color: #000000; color: white; padding: 25px; text-align: center;">
        <h1 style="margin: 0; font-size: 22px; letter-spacing: 2px;">DATASORT DATA SERVICES</h1>
      </div>
      <div style="padding: 30px; color: #1e293b;">
        <h2 style="margin-top: 0; color: #000000;">Hello ${safeName},</h2>
        <p>Your data extraction terminal account has been generated successfully. Use the parameters below to establish access:</p>
        
        <div style="background-color: #f8fafc; border-left: 4px solid #000000; padding: 15px; margin: 25px 0; font-family: monospace;">
          <p style="margin: 5px 0; font-size: 14px;"><strong>TERMINAL ID:</strong> <span style="color: #2563eb;">${safeLoginId}</span></p>
          <p style="margin: 5px 0; font-size: 14px;"><strong>PASSWORD:</strong> <span style="color: #2563eb;">${safePassword}</span></p>
        </div>

        <div style="text-align: center; margin: 30px 0;">
          <a href="https://www.datatechservice.in/login" target="_blank" style="background-color: #000000; color: #ffffff; padding: 14px 28px; font-weight: bold; text-decoration: none; border-radius: 8px; font-size: 13px; display: inline-block; letter-spacing: 1px; text-transform: uppercase;">
            Open Secure Login Terminal
          </a>
        </div>

        <p style="text-align: center; margin-top: 10px;">
          <a href="https://www.datatechservice.in" target="_blank" style="color: #64748b; font-size: 11px; text-decoration: underline;">www.datatechservice.in</a>
        </p>

        <p style="font-size: 12px; line-height: 1.6; color: #64748b; border-top: 1px solid #f1f5f9; padding-top: 20px; margin-top: 25px;">
          <strong>Security Protocol Warning:</strong> Your access node is currently initialized in evaluation status. Complete your profile build-out inside your dashboard to ensure configuration persistence.
        </p>
      </div>
      <div style="background-color: #f1f5f9; padding: 15px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0;">
        Automated system dispatch message. Do not reply to this endpoint directly.
      </div>
    </div>
  `;
}

function mapProviderError(error) {
  const code = error?.code || "";
  const responseCode = error?.responseCode;

  if (code === "EAUTH" || responseCode === 535 || responseCode === 534) {
    return "Email provider authentication failed. Please contact support.";
  }
  if (code === "EENVELOPE" || responseCode === 550 || responseCode === 553) {
    return "The email address could not accept messages from our sender.";
  }
  if (code === "ETIMEDOUT" || code === "ESOCKET" || code === "ECONNECTION") {
    return "Email server connection timed out. Please try resending in a moment.";
  }
  return "Unable to send your credentials email right now. Please try resending.";
}

export async function sendSignupCredentialsEmail({ name, email, loginId, rawPassword }) {
  const config = getEmailConfig();

  if (!config.ok) {
    console.error("[Signup Email] Configuration Error:", {
      errorCode: config.errorCode,
      hasEmailUser: Boolean(process.env.EMAIL_USER?.trim()),
      hasEmailPass: Boolean(process.env.EMAIL_PASS?.trim()),
    });
    return config;
  }

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: {
      user: config.user,
      pass: config.pass,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });

  try {
    const info = await transporter.sendMail({
      from: config.from,
      replyTo: config.user,
      to: email,
      subject: SIGNUP_EMAIL_SUBJECT,
      html: buildCredentialsEmailHtml({ name, loginId, rawPassword }),
    });

    if (Array.isArray(info.rejected) && info.rejected.length > 0) {
      console.error("[Signup Email] Provider rejected recipient:", {
        rejected: info.rejected,
        response: info.response,
      });
      return {
        ok: false,
        errorCode: "RECIPIENT_REJECTED",
        userMessage: "The email provider rejected delivery to this address.",
      };
    }

    return {
      ok: true,
      messageId: info.messageId,
    };
  } catch (error) {
    console.error("[Signup Email] Provider SMTP Error:", {
      name: error?.name,
      code: error?.code,
      command: error?.command,
      responseCode: error?.responseCode,
      response: error?.response,
      message: error?.message,
    });

    return {
      ok: false,
      errorCode: error?.code || "SMTP_SEND_FAILED",
      userMessage: mapProviderError(error),
    };
  }
}
