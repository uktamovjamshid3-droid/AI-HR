export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
    credentials: "same-origin",
  });
  const result = await response.json();
  if (!response.ok)
    throw new ApiError(
      result.error || "Не удалось выполнить запрос.",
      response.status,
    );
  return result;
}
export const post = <T>(
  path: string,
  value: unknown = {},
  options: RequestInit = {},
) => api<T>(path, { ...options, method: "POST", body: JSON.stringify(value) });
