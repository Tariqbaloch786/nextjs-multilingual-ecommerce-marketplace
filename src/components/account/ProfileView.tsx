"use client";

import { CircleAlert, LoaderCircle } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent } from "react";
import { updateProfileAction } from "@/actions/account";
import { ContactRow } from "@/components/account/ContactRow";
import { useRefreshSession } from "@/components/account/hooks";
import { isLocaleCode, LOCALES, type LocaleCode } from "@/config/site";
import type { ProfileDto } from "@/lib/account";
import {
  PROFILE_NAME_MAX,
  profileErrors,
  profileInputSchema,
  type ProfileField,
  type ProfileFieldErrorKey,
} from "@/lib/validation/profile";
import { useToastStore } from "@/stores/toast";

type FieldErrors = Partial<Record<ProfileField, ProfileFieldErrorKey>>;

const fieldClass = (invalid: boolean) =>
  `block h-11 w-full min-w-0 rounded-sm border bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:bg-surface-muted sm:max-w-md sm:text-sm ${
    invalid ? "border-danger" : "border-border hover:border-brand-300"
  }`;

function ErrorText({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} className="mt-1 flex items-start gap-1 text-sm text-danger">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 wrap-break-word">{children}</span>
    </p>
  );
}

/** Name + email language form (updateProfileAction). Email and phone are edited in ContactRow. */
function PersonalDetailsForm({ profile, onSaved }: { profile: ProfileDto; onSaved: (profile: ProfileDto) => void }) {
  const t = useTranslations("account.profile");
  const tData = useTranslations("accountData.errors");
  const pageLocale = useLocale();
  const refreshSession = useRefreshSession();
  const showToast = useToastStore((state) => state.show);
  const baseId = useId();
  const nameId = `${baseId}-name`;
  const nameHelpId = `${baseId}-name-help`;
  const nameErrorId = `${baseId}-name-error`;
  const languageId = `${baseId}-language`;
  const languageHelpId = `${baseId}-language-help`;
  const languageErrorId = `${baseId}-language-error`;
  const nameRef = useRef<HTMLInputElement>(null);

  const fallbackLocale: LocaleCode = isLocaleCode(pageLocale) ? pageLocale : "en";
  const [name, setName] = useState(profile.name ?? "");
  const [language, setLanguage] = useState<LocaleCode>(profile.preferredLocale ?? fallbackLocale);
  const [showErrors, setShowErrors] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const parsed = profileInputSchema.safeParse({ name, preferredLocale: language });
  const clientErrors: FieldErrors = parsed.success ? {} : profileErrors(parsed.error);
  const nameError = (showErrors ? clientErrors.name : undefined) ?? serverErrors.name;
  const languageError = (showErrors ? clientErrors.preferredLocale : undefined) ?? serverErrors.preferredLocale;
  const dirty = name.trim() !== (profile.name ?? "") || language !== profile.preferredLocale;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setFormError(null);
    if (!parsed.success) {
      setShowErrors(true);
      nameRef.current?.focus();
      return;
    }
    if (!dirty) return;
    setSaving(true);
    try {
      const result = await updateProfileAction({ name, preferredLocale: language });
      if (result.ok) {
        setServerErrors({});
        setShowErrors(false);
        setName(result.profile.name ?? "");
        setLanguage(result.profile.preferredLocale ?? language);
        onSaved(result.profile);
        showToast(t("saved"));
        await refreshSession();
        return;
      }
      if (result.error === "validation") {
        setServerErrors(result.fieldErrors);
        if (result.fieldErrors.name) nameRef.current?.focus();
        else setFormError(tData("validation"));
        return;
      }
      setFormError(result.error === "auth_required" ? tData("authRequired") : result.error === "not_found" ? tData("notFound") : tData("generic"));
    } catch (error) {
      console.error("[account] profile update failed", error);
      setFormError(tData("generic"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby={`${baseId}-title`} className="rounded-md border border-border bg-surface p-4 md:p-5">
      <h2 id={`${baseId}-title`} className="text-lg font-semibold">
        {t("personalTitle")}
      </h2>
      <form noValidate onSubmit={submit} aria-busy={saving || undefined} className="mt-4 space-y-5">
        {formError && (
          <p role="alert" className="flex items-start gap-2 rounded-sm border border-danger bg-surface p-3 text-sm text-danger">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 wrap-break-word">{formError}</span>
          </p>
        )}
        <div className="min-w-0">
          <label htmlFor={nameId} className="mb-1 block text-sm font-medium">
            {t("nameLabel")}
          </label>
          <input
            ref={nameRef}
            id={nameId}
            name="name"
            type="text"
            autoComplete="name"
            autoCapitalize="words"
            spellCheck={false}
            maxLength={PROFILE_NAME_MAX + 20}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (serverErrors.name) setServerErrors((errors) => ({ ...errors, name: undefined }));
            }}
            onBlur={() => setShowErrors(true)}
            placeholder={t("namePlaceholder")}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={[nameHelpId, nameError ? nameErrorId : null].filter(Boolean).join(" ")}
            className={fieldClass(Boolean(nameError))}
          />
          <p id={nameHelpId} className="mt-1 text-xs text-muted-foreground">
            {t("nameHelp")}
          </p>
          {nameError && <ErrorText id={nameErrorId}>{tData(nameError)}</ErrorText>}
        </div>

        <div className="min-w-0">
          <label htmlFor={languageId} className="mb-1 block text-sm font-medium">
            {t("languageLabel")}
          </label>
          <select
            id={languageId}
            name="preferredLocale"
            value={language}
            onChange={(event) => {
              if (isLocaleCode(event.target.value)) setLanguage(event.target.value);
              if (serverErrors.preferredLocale) setServerErrors((errors) => ({ ...errors, preferredLocale: undefined }));
            }}
            aria-invalid={languageError ? true : undefined}
            aria-describedby={[languageHelpId, languageError ? languageErrorId : null].filter(Boolean).join(" ")}
            className={`${fieldClass(Boolean(languageError))} pe-8`}
          >
            {LOCALES.map((option) => (
              <option key={option.code} value={option.code} lang={option.code}>
                {option.nativeName}
              </option>
            ))}
          </select>
          <p id={languageHelpId} className="mt-1 max-w-prose text-xs text-muted-foreground">
            {t("languageHelp")}
          </p>
          {languageError && <ErrorText id={languageErrorId}>{tData(languageError)}</ErrorText>}
        </div>

        <button
          type="submit"
          // aria-disabled (not disabled) so focus stays on the button after a save.
          aria-disabled={!dirty || saving || undefined}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-sm bg-brand-700 px-5 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-brand-700"
        >
          {saving && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
          {saving ? t("saving") : t("save")}
        </button>
      </form>
    </section>
  );
}

/**
 * Profile page body: personal details (name, email language) and the sign-in
 * identifiers (email, phone) with their verified change flows. The DTO is
 * kept in local state and replaced with what every action returns.
 * `phoneSignIn` comes from the server (phoneSignInAvailable in src/lib/account.ts).
 */
export function ProfileView({ initialProfile, phoneSignIn }: { initialProfile: ProfileDto; phoneSignIn: boolean }) {
  const t = useTranslations("account.profile");
  const format = useFormatter();
  const [profile, setProfile] = useState(initialProfile);
  const contactTitleId = useId();

  return (
    <div className="space-y-4">
      <PersonalDetailsForm profile={profile} onSaved={setProfile} />

      <section aria-labelledby={contactTitleId} className="rounded-md border border-border bg-surface">
        <div className="p-4 md:px-5">
          <h2 id={contactTitleId} className="text-lg font-semibold">
            {t("contactTitle")}
          </h2>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">{t("contactHint")}</p>
        </div>
        <ContactRow kind="email" profile={profile} onProfileChange={setProfile} phoneSignIn={phoneSignIn} />
        <ContactRow kind="phone" profile={profile} onProfileChange={setProfile} phoneSignIn={phoneSignIn} />
        {profile.linkedProviders.includes("google") && (
          <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground md:px-5">{t("googleLinked")}</p>
        )}
      </section>

      <p className="text-xs text-muted-foreground">
        {t("memberSince", { date: format.dateTime(new Date(profile.createdAt), { year: "numeric", month: "long" }) })}
      </p>
    </div>
  );
}
