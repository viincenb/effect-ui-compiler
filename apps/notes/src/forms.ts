// From the official ai-docs 26_forms.ts, unchanged: the errors, the Accounts
// service, the Validation rules, the async query and validateSignup.
import { Query, Validation } from "@effect/ui"
import { Context, Effect, Equal, Redacted, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

export class SignupRejected extends Schema.TaggedError<SignupRejected>()("SignupRejected", {
  field: Schema.Literals(["username", "email"]),
  message: Schema.String
}) {}

export interface NewAccount {
  readonly username: string
  readonly email: string
  readonly password: Redacted.Redacted<string>
}

// The app's own API. Its Layer calls the server and is provided where the
// form is mounted, as `Notes.layerHttp` is for the notes app.
export class Accounts extends Context.Service<
  Accounts,
  {
    isTaken(username: string): Effect.Effect<boolean>
    create(account: NewAccount): Effect.Effect<void, SignupRejected>
  }
>()("app/Accounts") {}

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

// Each field lists its rules. A field holds a string unless it names
// another Schema in `value`, such as `{ value: Schema.Boolean }` for a
// checkbox. An empty field shows its `required` message, or passes when it
// has none, and its rules only see a value that isn't empty. A rule is a
// predicate and a message, and `Validation.Rule` has the common ones.
//
// The mode decides when a field starts showing its result: here once it was
// edited. Every field shows once a submit was tried. By default each field
// stops at its first failing rule; `errors: "all"` collects every failing
// rule.
const Rule = Validation.Rule

export const SignupValidation = Validation.make(
  {
    username: {
      required: "Pick a username",
      rules: [Rule.minLength(3), Rule.pattern(/^[a-z0-9_]+$/, "Use lowercase letters, digits and _")]
    },
    email: {
      required: "Email is required",
      rules: [Rule.email("Please enter a valid email address")]
    },
    // A secret is `Schema.Redacted(Schema.String)`. That keeps this
    // component's whole state out of `history.state` and the server's page
    // state, so no field of the form restores or hydrates: keep such a form a
    // leaf component. To keep a secret out of history only, use a plain string
    // and clear it in the component's `restore`. `required` still sees an
    // empty one, and a rule unwraps it with `Redacted.value`.
    password: {
      value: Schema.Redacted(Schema.String),
      required: "Password is required",
      rules: [[(password) => Redacted.value(password).length >= 8, "Must be at least 8 characters"]]
    },
    // A predicate also gets every value, so it can compare two fields. It
    // runs whether or not the password passes its own rules. Two `Redacted`
    // compare by what they hold, so nothing is unwrapped.
    confirm: {
      value: Schema.Redacted(Schema.String),
      required: "Confirm your password",
      rules: [[(confirm, values) => Equal.equals(confirm, values.password), "Passwords must match"]]
    }
  },
  { mode: "onChange", errors: "all" }
)

// ---------------------------------------------------------------------------
// The username check and the submit
// ---------------------------------------------------------------------------

// "Is this username taken" is a read, so it is a query. A check passed to
// `validate` can't fail. A request that fails here would be a defect, and
// the server checks the username again when the account is created.
export class IsUsernameTaken extends Query.Service<IsUsernameTaken>()("accounts/IsUsernameTaken", {
  args: { username: Schema.String },
  success: Schema.Boolean,
  error: Schema.Never,
  staleTime: "30 seconds"
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const accounts = yield* Accounts
      return ({ username }) => accounts.isTaken(username)
    })
  )
}

export const TextFieldName = Schema.Literals(["username", "email"])
export const SecretFieldName = Schema.Literals(["password", "confirm"])

// Secret inputs carry `Schema.Redacted(Schema.String)` in their message and
// Command args too, so a devtools message log never receives a password in
// plain text.
export const validateSignup = (
  form: typeof SignupValidation.State.Type,
  usernameTaken: AsyncResult.AsyncResult<boolean>
) =>
  SignupValidation.validate(form, {
    username: AsyncResult.map(usernameTaken, (isTaken) => (isTaken ? ["That username is taken"] : []))
  })

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

// The Model holds `SignupValidation.State`: the values as typed, which
// fields were edited, whether a submit was tried and the server's errors.
// It never holds an error the rules produce. Those are derived each time.
