import { gerarXlsx } from "../nucleo/exportacao.js";

export async function exportarXlsx(
  nomeArquivo: string,
  cabecalho: string[],
  linhas: unknown[][],
): Promise<void> {
  const blob = await gerarXlsx(cabecalho, linhas);
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = nomeArquivo.endsWith(".xlsx") ? nomeArquivo : `${nomeArquivo}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60_000);
  }
}
