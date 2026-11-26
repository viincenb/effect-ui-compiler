// Official example: "Forms" (ai-docs 26_forms.ts): Validation, a debounced
// async check as a query, redacted secrets and a Command.Service that can fail.
import { Validation } from "@effect/ui"
import { Effect, Option, Redacted, Schema } from "effect"
import { commandService, component, emit, event, message, query, run, state } from "@effect/ui-sfc"
import {
  Accounts,
  IsUsernameTaken,
  SecretFieldName,
  SignupRejected,
  SignupValidation,
  TextFieldName,
  validateSignup
} from "./forms.ts"

export default component("SignupForm", () => {
  let form = state(
    SignupValidation.State,
    SignupValidation.init({
      username: "",
      email: "",
      password: Redacted.make(""),
      confirm: Redacted.make("")
    })
  )
  let submitting = state(false)

  const SignedUp = event({ username: Schema.String })

  // Asked only once the username passes its own rules, 300 ms after typing stops.
  const usernameTaken = query(
    IsUsernameTaken,
    () => (SignupValidation.passes(form, "username") ? { username: form.values.username } : undefined),
    { debounce: "300 millis" }
  )

  const CreateAccount = commandService(
    "accounts/CreateAccount",
    {
      args: { username: Schema.String, email: Schema.String, password: Schema.Redacted(Schema.String) }
    },
    Effect.gen(function* () {
      const accounts = yield* Accounts
      return (account) =>
        accounts.create(account).pipe(
          Effect.match({
            onSuccess: () => SucceededCreateAccount,
            onFailure: ({ field, message }) => FailedCreateAccount({ field, message })
          })
        )
    })
  )

  const UpdatedField = message({ name: TextFieldName, value: Schema.String }, ({ name, value }) => {
    if (submitting) return
    form = SignupValidation.change(form, name, value)
  })
  const UpdatedSecret = message({ name: SecretFieldName, value: Schema.Redacted(Schema.String) }, ({ name, value }) => {
    if (submitting) return
    form = SignupValidation.change(form, name, value)
  })
  const SubmittedForm = message(() => {
    const next = SignupValidation.submit(form)
    const values = validateSignup(next, usernameTaken).value
    if (Option.isNone(values)) {
      form = next
      return
    }
    if (submitting) return
    const { confirm: _, ...account } = values.value
    form = next
    submitting = true
    run(CreateAccount.make(account))
  })
  const SucceededCreateAccount = message(() => {
    submitting = false
    emit(SignedUp({ username: form.values.username }))
  })
  const FailedCreateAccount = message(
    { field: SignupRejected.fields.field, message: Schema.String },
    ({ field, message }) => {
      submitting = false
      form = SignupValidation.reject(form, field === "email" ? { email: [message] } : { username: [message] })
    }
  )

  const { fields } = validateSignup(form, usernameTaken)

  const Row = ({
    field,
    label,
    type,
    value,
    onInput
  }: {
    readonly field: Validation.Field<unknown>
    readonly label: string
    readonly type: string
    readonly value: string
    readonly onInput: (value: string) => Message
  }) => (
    <div>
      <label>
        {label}
        <input
          type={type}
          aria-invalid={field._tag === "Invalid" ? "true" : undefined}
          aria-required={field.required ? "true" : undefined}
          value={value}
          disabled={submitting}
          onInput={({ value }) => onInput(value)}
        />
      </label>
      {field._tag === "Validating" ? <span>Checking…</span> : null}
      {field._tag === "Invalid" ? (
        <ul role="alert">
          {field.errors.map((error) => (
            <li>{error}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
  const Text = ({
    name,
    label,
    type
  }: {
    readonly name: typeof TextFieldName.Type
    readonly label: string
    readonly type: string
  }) => (
    <Row
      field={fields[name]}
      label={label}
      type={type}
      value={fields[name].value}
      onInput={(value) => UpdatedField({ name, value })}
    />
  )
  const Secret = ({ name, label }: { readonly name: typeof SecretFieldName.Type; readonly label: string }) => (
    <Row
      field={fields[name]}
      label={label}
      type="password"
      value={Redacted.value(fields[name].value)}
      onInput={(value) => UpdatedSecret({ name, value: Redacted.make(value) })}
    />
  )

  return (
    <form novalidate onSubmit={SubmittedForm}>
      <Text name="username" label="Username" type="text" />
      <Text name="email" label="Email" type="email" />
      <Secret name="password" label="Password" />
      <Secret name="confirm" label="Confirm password" />
      <button type="submit" disabled={submitting}>
        {submitting ? "Creating account…" : "Create account"}
      </button>
    </form>
  )
})
