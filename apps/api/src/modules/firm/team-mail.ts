import { isEmail } from "class-validator";
import nodemailer from "nodemailer";

// Invitation credentials are independent of password recovery. No preview
// or development deployment can use a production mailbox.
export function invitationMailbox(organizationId: string) {
  if (
    process.env.VERCEL_ENV !== "production" ||
    !process.env.TEAM_INVITATIONS_GMAIL
  )
    return null;
  try {
    const { firmId, address, appPassword } = JSON.parse(
      process.env.TEAM_INVITATIONS_GMAIL,
    );
    if (
      firmId !== organizationId ||
      typeof address !== "string" ||
      !isEmail(address) ||
      typeof appPassword !== "string" ||
      !/^[a-z]{16}$/.test(appPassword)
    )
      return null;
    return async (
      email: string,
      code: string,
      role: string,
      company?: string,
    ) => {
      const transport = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: { user: address, pass: appPassword },
        disableFileAccess: true,
        disableUrlAccess: true,
        logger: false,
        debug: false,
        connectionTimeout: 7000,
        greetingTimeout: 7000,
        socketTimeout: 9000,
      });
      try {
        const result = await transport.sendMail({
          from: { name: "HisabDost AI", address },
          to: [{ name: "", address: email }],
          subject: "You are invited to HisabDost AI",
          text: [
            "ProBiz Consultants has invited you to HisabDost AI.",
            company
              ? "Client company · " + company.replace(/[\r\n]/g, " ")
              : "Firm workspace · ProBiz Consultants",
            "Role · " + role,
            "Open https://hisabdost-ai-web.vercel.app/join and enter your invited email and this private code.",
            "",
            code,
            "",
            "Your invitation expires in 24 hours. Review access before accepting. Never forward this code.",
            "If you did not expect this invitation, ignore the message.",
          ].join("\n"),
        });
        if (result.accepted.length !== 1) throw Error("Not accepted");
      } finally {
        transport.close();
      }
    };
  } catch {
    return null;
  }
}
