export const securityTabs = [
  { label: "Logins", server: true, sql: `
SELECT name AS [Login], type_desc AS [Type],
       CASE WHEN is_disabled=1 THEN N'Disabled' ELSE N'Enabled' END AS [Status],
       default_database_name AS [Default database], default_language_name AS [Language]
FROM sys.server_principals WHERE type IN ('S','U','G','E','X','C','K') ORDER BY name
` },
  { label: "Server roles", server: true, sql: `
SELECT r.name AS [Role], m.name AS [Member], r.is_fixed_role AS [Fixed role]
FROM sys.server_principals r
LEFT JOIN sys.server_role_members rm ON rm.role_principal_id=r.principal_id
LEFT JOIN sys.server_principals m ON m.principal_id=rm.member_principal_id
WHERE r.type='R' ORDER BY r.name, m.name
` },
  { label: "Server permissions", server: true, sql: `
SELECT p.name AS [Grantee], pe.state_desc AS [State], pe.permission_name AS [Permission], pe.class_desc AS [Class],
       COALESCE(CASE WHEN pe.class=101 THEN SUSER_NAME(pe.major_id) WHEN pe.class=100 THEN N'Server' END, CONVERT(nvarchar(30), pe.major_id)) AS [Target]
FROM sys.server_permissions pe JOIN sys.server_principals p ON p.principal_id=pe.grantee_principal_id
ORDER BY p.name, pe.class_desc, pe.permission_name, pe.major_id
` },
  { label: "Database users", server: false, sql: `
SELECT name AS [User], type_desc AS [Type], default_schema_name AS [Default schema],
       CASE WHEN type IN ('S','U','G') THEN SUSER_SNAME(sid) END AS [Mapped login]
FROM sys.database_principals WHERE type<>'R' ORDER BY name
` },
  { label: "Database roles", server: false, sql: `
SELECT r.name AS [Role], m.name AS [Member], r.is_fixed_role AS [Fixed role]
FROM sys.database_principals r
LEFT JOIN sys.database_role_members rm ON rm.role_principal_id=r.principal_id
LEFT JOIN sys.database_principals m ON m.principal_id=rm.member_principal_id
WHERE r.type='R' ORDER BY r.name, m.name
` },
  { label: "Database permissions", server: false, sql: `
SELECT p.name AS [Grantee], pe.state_desc AS [State], pe.permission_name AS [Permission], pe.class_desc AS [Class],
       CASE pe.class WHEN 0 THEN DB_NAME()
         WHEN 1 THEN OBJECT_SCHEMA_NAME(pe.major_id) + N'.' + OBJECT_NAME(pe.major_id)
         WHEN 3 THEN SCHEMA_NAME(pe.major_id)
         WHEN 4 THEN USER_NAME(pe.major_id)
         ELSE CONVERT(nvarchar(30), pe.major_id) END AS [Target],
       CASE WHEN pe.class=1 AND pe.minor_id>0 THEN COL_NAME(pe.major_id, pe.minor_id) END AS [Column]
FROM sys.database_permissions pe JOIN sys.database_principals p ON p.principal_id=pe.grantee_principal_id
ORDER BY p.name, pe.class_desc, pe.major_id, pe.minor_id, pe.permission_name
` },
];

export function securityTarget(index: number, database: string) {
  const tab = securityTabs[index];
  if (!tab) throw new Error("Geçersiz güvenlik sekmesi.");
  return { database: tab.server ? "master" : database, sql: tab.sql };
}
