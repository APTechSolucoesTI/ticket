import { MultipleRecordsField } from "@/components/multiple-records-field";
import { Input } from "@/components/ui/input";
import { maskPhone } from "@/lib/masks";

export function ContactChannelSelect({
  kind,
  primary,
  secondary,
  onChange,
  disabled,
  errors,
}: {
  kind: "email" | "phone";
  primary: string;
  secondary: string[];
  onChange: (primary: string, secondary: string[]) => void;
  disabled: boolean;
  errors: Record<string, string>;
}) {
  const email = kind === "email";
  const values = [primary, ...secondary];
  const field = email ? "secondary_emails" : "secondary_phones";
  const error =
    errors[kind] ||
    Object.entries(errors).find(([key]) => key === field || key.startsWith(`${field}.`))?.[1];
  const issueAt = (index: number) => errors[index === 0 ? kind : `${field}.${index - 1}`];

  function change(next: string[]) {
    const [first = "", ...rest] = next;
    onChange(first, rest);
  }

  return (
    <MultipleRecordsField
      id={`contact-${kind}`}
      label={email ? "E-mail" : "Telefone"}
      pluralLabel={email ? "E-mails" : "Telefones"}
      emptyLabel={email ? "Adicionar e-mails" : "Adicionar telefones"}
      rows={values.map((value, index) => ({
        key: index,
        display: value.trim() ? value : "",
        removable: Boolean(value || index > 0),
      }))}
      error={error}
      disabled={disabled}
      onAdd={() => change([...values, ""])}
      onRemove={(index) => change(values.filter((_, position) => position !== index))}
      onMakePrimary={(index) =>
        change([
          values[index],
          ...values.filter((value, position) => position !== index && value.trim()),
        ])
      }
      renderField={(index, id) => (
        <Input
          id={id}
          type={email ? "email" : "tel"}
          autoComplete="off"
          value={values[index]}
          aria-invalid={!!issueAt(index)}
          aria-describedby={issueAt(index) ? `${id}-error` : undefined}
          placeholder={email ? "nome@empresa.com.br" : "55 11 99999-9999"}
          onChange={(event) =>
            change(
              values.map((value, position) =>
                position === index
                  ? email
                    ? event.target.value
                    : maskPhone(event.target.value)
                  : value,
              ),
            )
          }
        />
      )}
      renderIssue={(index, id) =>
        issueAt(index) && (
          <p id={`${id}-error`} className="text-xs text-destructive">
            {issueAt(index)}
          </p>
        )
      }
    />
  );
}
