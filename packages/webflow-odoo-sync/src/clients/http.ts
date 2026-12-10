// La compilation des fonctions Vercel resout les types fetch differemment
// selon les versions hoisted de @types/node. Contrat structurel minimal :
// compile partout, le runtime reste le vrai fetch.
export interface HttpResponse {
  ok: boolean
  status: number
  json(): Promise<unknown>
  text(): Promise<string>
}

export type FetchLike = (url: string | URL, init: RequestInit) => Promise<HttpResponse>

export const fetchHttp: FetchLike = async (url, init) => {
  const response: unknown = await fetch(url, init)
  return response as HttpResponse
}
