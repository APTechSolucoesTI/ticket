import { Eye, EyeOff } from "lucide-react";
import {
  useLayoutEffect,
  useState,
  type ChangeEventHandler,
  type ComponentProps,
  type FocusEventHandler,
  type PointerEventHandler,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

function useFieldVisibility<T extends HTMLInputElement | HTMLTextAreaElement>({
  disabled,
  onFocus,
  onBlur,
  onChange,
  onPointerDown,
}: {
  disabled?: boolean;
  onFocus?: FocusEventHandler<T>;
  onBlur?: FocusEventHandler<T>;
  onChange?: ChangeEventHandler<T>;
  onPointerDown?: PointerEventHandler<T>;
}) {
  const [visible, setVisible] = useState(false);

  useLayoutEffect(() => {
    function hide() {
      setVisible(false);
    }
    function hideWhenBackgrounded() {
      if (document.hidden) hide();
    }
    window.addEventListener("blur", hide);
    document.addEventListener("visibilitychange", hideWhenBackgrounded);
    return () => {
      window.removeEventListener("blur", hide);
      document.removeEventListener("visibilitychange", hideWhenBackgrounded);
      hide();
    };
  }, []);

  const shown = visible && !disabled;
  const field: {
    onFocus: FocusEventHandler<T>;
    onBlur: FocusEventHandler<T>;
    onChange: ChangeEventHandler<T>;
    onPointerDown: PointerEventHandler<T>;
  } = {
    onFocus(event) {
      setVisible(!document.hidden);
      onFocus?.(event);
    },
    onBlur(event) {
      setVisible(false);
      onBlur?.(event);
    },
    onChange(event) {
      if (event.currentTarget === document.activeElement && !document.hidden) setVisible(true);
      onChange?.(event);
    },
    onPointerDown(event) {
      if (event.button === 0 && event.currentTarget === document.activeElement && !document.hidden)
        setVisible(true);
      onPointerDown?.(event);
    },
  };
  return {
    field,
    button: {
      visible: shown,
      disabled,
      onToggle: () => setVisible(!shown && !document.hidden),
      onBlur: () => setVisible(false),
    },
  };
}

function VisibilityButton({
  label,
  target,
  visible,
  disabled,
  onToggle,
  onBlur,
  focusOnHide,
}: {
  label: string;
  target: string | undefined;
  visible: boolean;
  disabled: boolean | undefined;
  onToggle: () => void;
  onBlur: () => void;
  focusOnHide?: boolean;
}) {
  const name = `${visible ? "Ocultar" : "Mostrar"} ${label}`;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="absolute top-0 right-0 size-11 text-muted-foreground sm:size-9"
      aria-label={name}
      aria-controls={target}
      title={name}
      disabled={disabled}
      onMouseDown={(event) => {
        const field = event.currentTarget.previousElementSibling;
        if (field === document.activeElement) event.preventDefault();
      }}
      onClick={(event) => {
        if (focusOnHide && visible) event.currentTarget.focus();
        onToggle();
      }}
      onBlur={onBlur}
    >
      {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
    </Button>
  );
}

export function VaultProtectedInput({
  label,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, "type"> & { label: string }) {
  const { field, button } = useFieldVisibility<HTMLInputElement>(props);

  return (
    <div className="relative">
      <Input
        {...props}
        {...field}
        className={cn("pr-12 sm:pr-10", className)}
        type={button.visible ? "text" : "password"}
      />
      <VisibilityButton label={label} target={props.id} {...button} />
    </div>
  );
}

export function VaultProtectedTextarea({
  label,
  value,
  readOnly,
  className,
  ...props
}: ComponentProps<typeof Textarea> & { label: string; value: string }) {
  const { field, button } = useFieldVisibility<HTMLTextAreaElement>(props);

  return (
    <div className="relative">
      <Textarea
        {...props}
        {...field}
        value={button.visible ? value : value && "••••••••"}
        readOnly={readOnly || !button.visible}
        className={cn("pr-12 sm:pr-10", className)}
      />
      <VisibilityButton label={label} target={props.id} {...button} focusOnHide />
    </div>
  );
}
