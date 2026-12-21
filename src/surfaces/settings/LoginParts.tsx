// A CLI's sign-in, shown where it was asked from: a provider's or an
// account's card in Settings, or the card of a chat its login stopped. The
// machine runs the CLI's login with no terminal; the card waits on the
// browser (Open or Reopen, Cancel), shows a device code to enter on the page
// (Codex, Grok), says why it failed (Try again) and that it signed in. The one
// dialog is for the code Claude's page may give to paste back here.
import { CheckCircle2Icon, CircleAlertIcon, LoaderCircleIcon, XIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button, IconButton, Overlay, TextInput } from "../../chrome/kit";
import { ProviderIcon } from "../../chrome/ProviderIcon";
import { waitingHint, type SignIn } from "../../hooks/useSignIn";
import { sendCode, typeCode } from "../../lib/agentAccounts";
import type { ProviderId } from "../../lib/providers";
import { errorText } from "../../lib/remotes";
import { DialogGroup, DialogHeader } from "./integrations/dialog";
import { PROVIDER_META } from "./providerMeta";
import { CopyButton, Notice, toast } from "./ui";

const fail = (reason: unknown) => toast(errorText(reason), "danger");

/** The device code to enter on the page, to copy. */
export function LoginCode({ code }: { code: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="font-mono text-[14px] font-semibold tracking-wider select-text" data-login-code>
        {code}
      </span>
      <CopyButton text={code} label="Copy code" className="size-6" />
    </span>
  );
}

/** A sign-in on a Settings card, under its header; nothing when none runs. */
export function LoginNotice({ signIn }: { signIn: SignIn }) {
  const { login, flow } = signIn;
  if (!login) return null;
  const line = (icon: LucideIcon, ink: string, title: ReactNode, body: ReactNode, actions: ReactNode, spinning = false) => (
    <Notice icon={icon} ink={ink} spinning={spinning} title={title} actions={actions}>
      {body}
    </Notice>
  );
  if (login.phase === "done") return line(CheckCircle2Icon, "text-success", "Signed in", null, null);
  if (login.phase === "failed")
    return line(
      CircleAlertIcon,
      "text-danger",
      "Couldn’t sign in",
      login.error ?? "The sign-in did not finish.",
      <>
        <Button variant="ghost" size="sm" onClick={signIn.start}>
          Try again
        </Button>
        <IconButton icon={XIcon} label="Dismiss" title="Dismiss" className="size-7" onClick={signIn.cancel} />
      </>,
    );
  return (
    <>
      {line(
        LoaderCircleIcon,
        "text-icon",
        login.phase === "opening" ? "Opening sign-in…" : "Finish signing in in your browser",
        flow && (
          <span className="flex flex-col gap-0.5">
            {waitingHint(signIn, "This updates once you’re done.")}
            {flow.userCode && <LoginCode code={flow.userCode} />}
          </span>
        ),
        <>
          {flow && (
            <Button variant="ghost" size="sm" onClick={signIn.openPage}>
              {signIn.unopened ? "Open" : "Reopen"}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={signIn.cancel}>
            Cancel
          </Button>
        </>,
        true,
      )}
      <PasteCodeDialog signIn={signIn} />
    </>
  );
}

/** The mark heading a sheet: a CLI's icon, or a glyph, on a tile. */
export function Mark({ provider, icon: Icon }: { provider?: ProviderId; icon?: LucideIcon }) {
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-canvas shadow-[0_0_0_1px_var(--color-hairline)]">
      {provider ? <ProviderIcon provider={provider} className="size-6" /> : Icon && <Icon className="size-5 text-icon" />}
    </span>
  );
}

/**
 * The code Claude's page gives, to paste back, once its page was opened here.
 * Closing it leaves the sign-in waiting; it goes once the sign-in is over. A
 * code the CLI refuses but asks again for says why under it, ready for the
 * next; one that ends the sign-in says why on the card.
 */
export function PasteCodeDialog({ signIn }: { signIn: SignIn }) {
  const { login, pasting } = signIn;
  if (!pasting || login?.phase !== "waiting") return null;
  const { code } = login;
  const name = PROVIDER_META[login.provider as ProviderId]?.name ?? login.provider;
  const send = () => {
    if (!code.trim() || login.sending) return;
    void sendCode(signIn.envId, signIn.accountId, code).catch(fail);
  };
  return (
    <Overlay onClose={signIn.closePaste} label="Paste the sign-in code" width="w-[460px]">
      <DialogHeader
        mark={<Mark provider={login.provider as ProviderId} />}
        title="Paste the sign-in code"
        subtitle={`From the ${name} page, once you sign in`}
        onClose={signIn.closePaste}
      />
      <DialogGroup>
        <div className="flex items-center gap-2 py-3">
          <TextInput
            value={code}
            placeholder="Paste the code"
            aria-label="Sign-in code"
            disabled={login.sending}
            onChange={(event) => typeCode(signIn.envId, signIn.accountId, event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              send();
            }}
            className="min-w-0 flex-1"
          />
          <Button loading={login.sending} disabled={!code.trim()} onClick={send}>
            Send
          </Button>
        </div>
        {login.codeError && (
          <p role="alert" data-code-error className="-mt-1 pb-3 text-[12px] leading-4 text-danger">
            {login.codeError}
          </p>
        )}
      </DialogGroup>
    </Overlay>
  );
}
