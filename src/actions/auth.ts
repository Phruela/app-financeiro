"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const signInSchema = z.object({
  email: z.string().trim().email("Informe um e-mail válido."),
  password: z.string().min(6, "A senha deve ter pelo menos 6 caracteres."),
});

export interface SignInState {
  error: string | null;
}

export async function signInAction(
  _prevState: SignInState,
  formData: FormData
): Promise<SignInState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Dados de login inválidos.",
    };
  }

  let supabase;
  try {
    supabase = await createClient();
  } catch {
    return {
      error:
        "Variáveis do Supabase não configuradas. Preencha o arquivo .env.local.",
    };
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error || !data.user) {
    return {
      error: "E-mail ou senha incorretos.",
    };
  }

  const ownerUserId = process.env.SUPABASE_OWNER_USER_ID?.trim();
  if (ownerUserId && data.user.id !== ownerUserId) {
    await supabase.auth.signOut();
    return {
      error: "Usuário não autorizado para acessar este painel.",
    };
  }

  redirect("/");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
