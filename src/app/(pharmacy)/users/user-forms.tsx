"use client";

import { Grid3x3, KeyRound, Pencil, UserPlus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import { resetPassword, saveUser, setUserPin } from "./actions";

export type UserRow = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "manager" | "staff";
  /** Main branch; null for admins. */
  branchId: string | null;
  otherBranchIds: string[];
  pharmacistLicense: string | null;
};

export type BranchOption = { id: string; name: string };

/*
 * Each form lives inside its Modal, which unmounts it on close, so a typed
 * password and any validation errors are gone the next time it opens.
 */

function UserForm({
  user,
  branches,
  defaultBranchId,
  isSelf,
  canAddAdmin,
  onDone,
}: {
  user?: UserRow;
  branches: BranchOption[];
  defaultBranchId: string;
  isSelf: boolean;
  canAddAdmin: boolean;
  onDone: () => void;
}) {
  const t = useT();
  const { onSubmit, pending, errors } = useFormAction(saveUser, { onSuccess: onDone });
  const [role, setRole] = useState<UserRow["role"]>(user?.role ?? "staff");
  const [mainBranchId, setMainBranchId] = useState(user?.branchId ?? defaultBranchId);

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      {user && <input type="hidden" name="id" value={user.id} />}
      <Field label={t("common.name")} htmlFor="user-name" error={errors.name} required>
        <Input
          id="user-name"
          name="name"
          defaultValue={user?.name}
          maxLength={100}
          required
          autoFocus
        />
      </Field>
      <Field label={t("common.email")} htmlFor="user-email" error={errors.email} required>
        <Input
          id="user-email"
          name="email"
          type="email"
          autoComplete="off"
          defaultValue={user?.email}
          required
        />
      </Field>
      <Field
        label={t("users.role")}
        htmlFor="user-role"
        error={errors.role}
        hint={
          isSelf
            ? t("users.notYourself")
            : canAddAdmin
              ? t("users.roleHint")
              : t("users.adminLimit")
        }
        required
      >
        {/* A disabled select is not submitted, so the role travels in a hidden field. */}
        {isSelf && <input type="hidden" name="role" value={role} />}
        <Select
          id="user-role"
          name={isSelf ? undefined : "role"}
          value={role}
          onChange={(e) => setRole(e.target.value as UserRow["role"])}
          disabled={isSelf}
        >
          <option value="staff">{t("users.roleStaff")}</option>
          <option value="manager">{t("users.roleManager")}</option>
          <option value="admin" disabled={!canAddAdmin}>
            {t("users.roleAdmin")}
          </option>
        </Select>
      </Field>
      {role !== "admin" && (
        <Field
          label={t("users.mainBranch")}
          htmlFor="user-branch"
          error={errors.branchId}
          hint={t("users.mainBranchHint")}
          required
        >
          <Select
            id="user-branch"
            name="branchId"
            value={mainBranchId}
            onChange={(e) => setMainBranchId(e.target.value)}
            required
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {role !== "admin" && branches.length > 1 && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">{t("users.otherBranches")}</legend>
          {branches
            .filter((b) => b.id !== mainBranchId)
            .map((b) => (
              <label key={b.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="otherBranchIds"
                  value={b.id}
                  defaultChecked={user?.otherBranchIds.includes(b.id)}
                  className="size-4 accent-primary"
                />
                {b.name}
              </label>
            ))}
          <p className="text-xs text-muted-foreground">{t("users.otherBranchesHint")}</p>
        </fieldset>
      )}
      <Field
        label={t("users.pharmacistLicense")}
        htmlFor="user-license"
        error={errors.pharmacistLicense}
        hint={t("users.pharmacistLicenseHint")}
      >
        <Input id="user-license" name="pharmacistLicense" defaultValue={user?.pharmacistLicense ?? ""} maxLength={50} />
      </Field>
      {!user && (
        <Field
          label={t("users.password")}
          htmlFor="user-password"
          error={errors.password}
          hint={t("users.passwordHint")}
          required
        >
          <Input
            id="user-password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </Field>
      )}
      <ModalFooter>
        <Button variant="outline" onClick={onDone} disabled={pending}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? t("common.saving") : t("common.save")}
        </Button>
      </ModalFooter>
    </form>
  );
}

/** "Add user" button, or a pencil icon when editing, plus the form dialog. */
export function UserFormButton({
  user,
  branches,
  defaultBranchId,
  isSelf = false,
  canAddAdmin = true,
}: {
  user?: UserRow;
  /** Active branches a staff member can be assigned to. */
  branches: BranchOption[];
  defaultBranchId: string;
  isSelf?: boolean;
  /** False when the plan's admin seats are taken, so the Admin role is offered disabled. */
  canAddAdmin?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);

  return (
    <>
      {user ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("common.edit")}
          title={t("common.edit")}
          onClick={() => setOpen(true)}
        >
          <Pencil />
        </Button>
      ) : (
        <Button onClick={() => setOpen(true)}>
          <UserPlus />
          {t("users.add")}
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={user ? t("users.edit") : t("users.add")}
        size="sm"
      >
        <UserForm
          user={user}
          branches={branches}
          defaultBranchId={defaultBranchId}
          isSelf={isSelf}
          canAddAdmin={canAddAdmin}
          onDone={() => setOpen(false)}
        />
      </Modal>
    </>
  );
}

function ResetPasswordForm({ userId, onDone }: { userId: string; onDone: () => void }) {
  const t = useT();
  const { onSubmit, pending, errors } = useFormAction(resetPassword, { onSuccess: onDone });

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <input type="hidden" name="userId" value={userId} />
      <Field
        label={t("users.newPassword")}
        htmlFor="reset-password"
        error={errors.password}
        hint={t("users.passwordHint")}
        required
      >
        <Input
          id="reset-password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          autoFocus
        />
      </Field>
      <ModalFooter>
        <Button variant="outline" onClick={onDone} disabled={pending}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? t("common.saving") : t("users.resetPassword")}
        </Button>
      </ModalFooter>
    </form>
  );
}

export function ResetPasswordButton({ user }: { user: { id: string; name: string } }) {
  const t = useT();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t("users.resetPassword")}
        title={t("users.resetPassword")}
        onClick={() => setOpen(true)}
      >
        <KeyRound />
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("users.resetPassword")}
        description={t("users.resetPasswordFor", { name: user.name })}
        size="sm"
      >
        <ResetPasswordForm userId={user.id} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

function PinForm({ userId, onDone }: { userId: string; onDone: () => void }) {
  const t = useT();
  const { onSubmit, pending, errors } = useFormAction(setUserPin, { onSuccess: onDone });

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <input type="hidden" name="userId" value={userId} />
      <Field label={t("users.newPin")} htmlFor="user-pin" error={errors.pin} hint={t("users.pinHint")} required>
        <Input
          id="user-pin"
          name="pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]{4,6}"
          minLength={4}
          maxLength={6}
          required
          autoFocus
          className="text-center text-xl tracking-[0.4em]"
        />
      </Field>
      <ModalFooter>
        <Button variant="outline" onClick={onDone} disabled={pending}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? t("common.saving") : t("users.savePin")}
        </Button>
      </ModalFooter>
    </form>
  );
}

/** Sets a user's cash drawer PIN (shown in the users table). */
export function SetPinButton({ user }: { user: { id: string; name: string; hasPin: boolean } }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const label = user.hasPin ? t("users.changePin") : t("users.setPin");

  return (
    <>
      <Button variant="ghost" size="icon" aria-label={label} title={label} onClick={() => setOpen(true)}>
        <Grid3x3 />
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        description={t("users.pinFor", { name: user.name })}
        size="sm"
      >
        <PinForm userId={user.id} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}
