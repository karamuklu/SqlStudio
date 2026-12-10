interface SqlDiagnostic {
  offset: number;
  length: number;
  message: string;
}

// Check delimiters locally without assuming a server dialect feature is invalid.
export function sqlDiagnostics(sql: string): SqlDiagnostic[] {
  const issues: SqlDiagnostic[] = [];
  const parens: number[] = [];
  const comments: number[] = [];
  let quote: { end: string; offset: number } | undefined;
  const tokens = /\/\*|\*\/|--|\r\n|[\r\n()[\]'"]/g;
  let lineComment = false;
  for (let match = tokens.exec(sql); match; match = tokens.exec(sql)) {
    const token = match[0];
    const offset = match.index;
    if (lineComment) {
      if (/^[\r\n]/.test(token)) lineComment = false;
      continue;
    }
    if (quote) {
      if (token === quote.end) {
        if (sql[offset + 1] === token) tokens.lastIndex = offset + 2;
        else quote = undefined;
      }
      continue;
    }
    if (token === "/*") comments.push(offset);
    else if (comments.length) {
      if (token === "*/") comments.pop();
    } else if (token === "--") lineComment = true;
    else if (token === "'" || token === '"' || token === "[") quote = { end: token === "[" ? "]" : token, offset };
    else if (token === "(") parens.push(offset);
    else if (token === ")" && parens.pop() === undefined) issues.push({ offset, length: 1, message: "Bu kapanış parantezinin karşılığı yok." });
  }
  if (quote) issues.push({ offset: quote.offset, length: 1, message: "Metin veya tanımlayıcı kapatılmadı." });
  if (comments.length) issues.push({ offset: comments[0], length: 2, message: "Blok yorum kapatılmadı." });
  if (!quote && !comments.length) for (const offset of parens) {
    issues.push({ offset, length: 1, message: "Kapanış parantezi eksik." });
  }
  return issues;
}
