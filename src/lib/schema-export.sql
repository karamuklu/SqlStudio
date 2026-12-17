SET NOCOUNT ON;

-- Catalog names, type descriptors and stored SQL can use different collations.
-- Normalize operands before combining them while retaining emitted COLLATE clauses.
DECLARE @column_separator nvarchar(2) = N',' + NCHAR(10);

IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'VIEW DEFINITION'), 0) = 0
    THROW 50001, N'Sema aktarimi icin veritabani duzeyinde VIEW DEFINITION izni gerekli.', 1;

SELECT s.name AS schema_name,
       N'CREATE SCHEMA ' + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N';' AS definition
FROM sys.schemas s
WHERE s.name <> N'dbo' AND (EXISTS (SELECT 1 FROM sys.types ty WHERE ty.schema_id = s.schema_id AND ty.is_user_defined = 1) OR EXISTS (
    SELECT 1 FROM sys.objects o
    WHERE o.schema_id = s.schema_id AND o.is_ms_shipped = 0
      AND o.type IN ('U','V','P','PC','RF','FN','IF','TF','FS','FT','TR','TA','SN')
))
ORDER BY s.name;

SELECT s.name AS schema_name, t.name AS object_name,
       N'CREATE TABLE ' + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(t.name) COLLATE DATABASE_DEFAULT)
       + N' (' + NCHAR(10) + (cols.definition COLLATE DATABASE_DEFAULT) + NCHAR(10) + N');' AS definition
FROM sys.tables t
JOIN sys.schemas s ON s.schema_id = t.schema_id
CROSS APPLY (
    SELECT STRING_AGG(CONVERT(nvarchar(max),
        N'    ' + (QUOTENAME(c.name) COLLATE DATABASE_DEFAULT) + CASE WHEN cc.object_id IS NOT NULL THEN
            N' AS ' + (cc.definition COLLATE DATABASE_DEFAULT) + CASE WHEN cc.is_persisted = 1 THEN N' PERSISTED' ELSE N'' END
        ELSE N' ' + CASE WHEN ty.is_user_defined = 1 THEN (QUOTENAME(SCHEMA_NAME(ty.schema_id)) COLLATE DATABASE_DEFAULT) + N'.' ELSE N'' END
            + (QUOTENAME(ty.name) COLLATE DATABASE_DEFAULT)
            + CASE
                WHEN ty.is_user_defined = 1 THEN N''
                WHEN ty.name IN ('varchar','char','binary','varbinary','nvarchar','nchar') THEN
                    N'(' + CASE WHEN c.max_length = -1 THEN N'MAX' ELSE
                        CONVERT(nvarchar(10), c.max_length / CASE WHEN ty.name IN ('nvarchar','nchar') THEN 2 ELSE 1 END) END + N')'
                WHEN ty.name IN ('numeric','decimal') THEN N'(' + CONVERT(nvarchar(10), c.precision) + N',' + CONVERT(nvarchar(10), c.scale) + N')'
                WHEN ty.name IN ('datetime2','datetimeoffset','time') THEN N'(' + CONVERT(nvarchar(10), c.scale) + N')'
                WHEN ty.name = 'float' THEN N'(' + CONVERT(nvarchar(10), c.precision) + N')'
                WHEN c.xml_collection_id <> 0 THEN N'(' + CASE WHEN c.is_xml_document = 1 THEN N'DOCUMENT ' ELSE N'CONTENT ' END
                    + (QUOTENAME(SCHEMA_NAME(xc.schema_id)) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(xc.name) COLLATE DATABASE_DEFAULT) + N')'
                ELSE N''
              END
            + CASE WHEN c.collation_name IS NOT NULL THEN N' COLLATE ' + (c.collation_name COLLATE DATABASE_DEFAULT) ELSE N'' END
            + CASE WHEN ic.object_id IS NOT NULL THEN N' IDENTITY(' + CONVERT(nvarchar(100), ic.seed_value)
                + N',' + CONVERT(nvarchar(100), ic.increment_value) + N')'
                + CASE WHEN ic.is_not_for_replication = 1 THEN N' NOT FOR REPLICATION' ELSE N'' END ELSE N'' END
            + CASE WHEN c.is_rowguidcol = 1 THEN N' ROWGUIDCOL' ELSE N'' END
            + CASE WHEN c.is_filestream = 1 THEN N' FILESTREAM' ELSE N'' END
            + CASE WHEN c.is_sparse = 1 THEN N' SPARSE' ELSE N'' END
            + CASE WHEN c.is_column_set = 1 THEN N' COLUMN_SET FOR ALL_SPARSE_COLUMNS' ELSE N'' END
            + CASE WHEN c.is_nullable = 1 THEN N' NULL' ELSE N' NOT NULL' END
            + CASE WHEN dc.object_id IS NOT NULL THEN N' CONSTRAINT ' + (QUOTENAME(dc.name) COLLATE DATABASE_DEFAULT) + N' DEFAULT ' + (dc.definition COLLATE DATABASE_DEFAULT) ELSE N'' END
        END), @column_separator) WITHIN GROUP (ORDER BY c.column_id) AS definition
    FROM sys.columns c
    JOIN sys.types ty ON ty.user_type_id = c.user_type_id
    LEFT JOIN sys.computed_columns cc ON cc.object_id = c.object_id AND cc.column_id = c.column_id
    LEFT JOIN sys.identity_columns ic ON ic.object_id = c.object_id AND ic.column_id = c.column_id
    LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
    LEFT JOIN sys.xml_schema_collections xc ON xc.xml_collection_id = c.xml_collection_id
    WHERE c.object_id = t.object_id
) cols
WHERE t.is_ms_shipped = 0
ORDER BY s.name, t.name;

SELECT s.name COLLATE DATABASE_DEFAULT AS schema_name, o.name COLLATE DATABASE_DEFAULT AS object_name, o.type_desc COLLATE DATABASE_DEFAULT AS object_type,
       CASE WHEN (m.definition COLLATE DATABASE_DEFAULT) IS NULL THEN NULL ELSE
          N'SET ANSI_NULLS ' + CASE WHEN m.uses_ansi_nulls = 1 THEN N'ON' ELSE N'OFF' END + N';' + NCHAR(10) + N'GO' + NCHAR(10)
        + N'SET QUOTED_IDENTIFIER ' + CASE WHEN m.uses_quoted_identifier = 1 THEN N'ON' ELSE N'OFF' END + N';' + NCHAR(10) + N'GO' + NCHAR(10)
        + (m.definition COLLATE DATABASE_DEFAULT) END AS definition
FROM sys.objects o
JOIN sys.schemas s ON s.schema_id = o.schema_id
LEFT JOIN sys.sql_modules m ON m.object_id = o.object_id
WHERE o.is_ms_shipped = 0 AND o.type IN ('V','P','PC','RF','FN','IF','TF','FS','FT','TR','TA')
UNION ALL
SELECT N'', tr.name COLLATE DATABASE_DEFAULT, N'DATABASE_TRIGGER', (m.definition COLLATE DATABASE_DEFAULT)
FROM sys.triggers tr
LEFT JOIN sys.sql_modules m ON m.object_id = tr.object_id
WHERE tr.parent_class = 0 AND tr.is_ms_shipped = 0
ORDER BY object_type, schema_name, object_name;

SELECT (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(t.name) COLLATE DATABASE_DEFAULT) AS object_name,
       N'ALTER TABLE ' + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(t.name) COLLATE DATABASE_DEFAULT) + N' ADD CONSTRAINT '
       + (QUOTENAME(k.name) COLLATE DATABASE_DEFAULT) + CASE WHEN k.type = 'PK' THEN N' PRIMARY KEY ' ELSE N' UNIQUE ' END
       + (i.type_desc COLLATE DATABASE_DEFAULT) + N' (' + (cols.definition COLLATE DATABASE_DEFAULT) + N');' AS definition
FROM sys.key_constraints k
JOIN sys.tables t ON t.object_id = k.parent_object_id
JOIN sys.schemas s ON s.schema_id = t.schema_id
JOIN sys.indexes i ON i.object_id = t.object_id AND i.index_id = k.unique_index_id
CROSS APPLY (
    SELECT STRING_AGG(CONVERT(nvarchar(max), (QUOTENAME(c.name) COLLATE DATABASE_DEFAULT) + CASE WHEN ic.is_descending_key = 1 THEN N' DESC' ELSE N' ASC' END), N', ')
        WITHIN GROUP (ORDER BY ic.key_ordinal) AS definition
    FROM sys.index_columns ic
    JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE ic.object_id = t.object_id AND ic.index_id = i.index_id AND ic.key_ordinal > 0
) cols
WHERE t.is_ms_shipped = 0 AND i.type IN (1,2)
ORDER BY s.name, t.name, k.name;

SELECT cc.name AS object_name,
       N'ALTER TABLE ' + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(t.name) COLLATE DATABASE_DEFAULT)
       + CASE WHEN cc.is_not_trusted = 1 OR cc.is_disabled = 1 THEN N' WITH NOCHECK' ELSE N' WITH CHECK' END
       + N' ADD CONSTRAINT ' + (QUOTENAME(cc.name) COLLATE DATABASE_DEFAULT) + N' CHECK '
       + CASE WHEN cc.is_not_for_replication = 1 THEN N'NOT FOR REPLICATION ' ELSE N'' END + (cc.definition COLLATE DATABASE_DEFAULT) + N';'
       + CASE WHEN cc.is_disabled = 1 THEN NCHAR(10) + N'ALTER TABLE ' + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(t.name) COLLATE DATABASE_DEFAULT)
           + N' NOCHECK CONSTRAINT ' + (QUOTENAME(cc.name) COLLATE DATABASE_DEFAULT) + N';' ELSE N'' END AS definition
FROM sys.check_constraints cc
JOIN sys.tables t ON t.object_id = cc.parent_object_id
JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE t.is_ms_shipped = 0
ORDER BY s.name, t.name, cc.name;

SELECT fk.name AS object_name,
       N'ALTER TABLE ' + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(t.name) COLLATE DATABASE_DEFAULT)
       + CASE WHEN fk.is_not_trusted = 1 OR fk.is_disabled = 1 THEN N' WITH NOCHECK' ELSE N' WITH CHECK' END
       + N' ADD CONSTRAINT ' + (QUOTENAME(fk.name) COLLATE DATABASE_DEFAULT) + N' FOREIGN KEY (' + (cols.parent_cols COLLATE DATABASE_DEFAULT) + N') REFERENCES '
       + (QUOTENAME(rs.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(rt.name) COLLATE DATABASE_DEFAULT) + N' (' + (cols.ref_cols COLLATE DATABASE_DEFAULT) + N')'
       + N' ON DELETE ' + (REPLACE(fk.delete_referential_action_desc, N'_', N' ') COLLATE DATABASE_DEFAULT)
       + N' ON UPDATE ' + (REPLACE(fk.update_referential_action_desc, N'_', N' ') COLLATE DATABASE_DEFAULT)
       + CASE WHEN fk.is_not_for_replication = 1 THEN N' NOT FOR REPLICATION' ELSE N'' END + N';'
       + CASE WHEN fk.is_disabled = 1 THEN NCHAR(10) + N'ALTER TABLE ' + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(t.name) COLLATE DATABASE_DEFAULT)
           + N' NOCHECK CONSTRAINT ' + (QUOTENAME(fk.name) COLLATE DATABASE_DEFAULT) + N';' ELSE N'' END AS definition
FROM sys.foreign_keys fk
JOIN sys.tables t ON t.object_id = fk.parent_object_id
JOIN sys.schemas s ON s.schema_id = t.schema_id
JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id
JOIN sys.schemas rs ON rs.schema_id = rt.schema_id
CROSS APPLY (
    SELECT STRING_AGG(CONVERT(nvarchar(max), (QUOTENAME(pc.name) COLLATE DATABASE_DEFAULT)), N', ') WITHIN GROUP (ORDER BY fc.constraint_column_id) AS parent_cols,
           STRING_AGG(CONVERT(nvarchar(max), (QUOTENAME(rc.name) COLLATE DATABASE_DEFAULT)), N', ') WITHIN GROUP (ORDER BY fc.constraint_column_id) AS ref_cols
    FROM sys.foreign_key_columns fc
    JOIN sys.columns pc ON pc.object_id = fc.parent_object_id AND pc.column_id = fc.parent_column_id
    JOIN sys.columns rc ON rc.object_id = fc.referenced_object_id AND rc.column_id = fc.referenced_column_id
    WHERE fc.constraint_object_id = fk.object_id
) cols
WHERE t.is_ms_shipped = 0
ORDER BY s.name, t.name, fk.name;

SELECT s.name AS schema_name, ty.name AS object_name,
       CASE WHEN ty.is_assembly_type = 0 AND ty.is_table_type = 0 THEN
         N'CREATE TYPE ' + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(ty.name) COLLATE DATABASE_DEFAULT)
         + N' FROM ' + (QUOTENAME(base.name) COLLATE DATABASE_DEFAULT)
         + CASE
           WHEN base.name IN ('varchar','char','binary','varbinary','nvarchar','nchar') THEN N'('
             + CASE WHEN ty.max_length = -1 THEN N'MAX' ELSE CONVERT(nvarchar(10), ty.max_length / CASE WHEN base.name IN ('nchar','nvarchar') THEN 2 ELSE 1 END) END + N')'
           WHEN base.name IN ('decimal','numeric') THEN N'(' + CONVERT(nvarchar(10), ty.precision) + N',' + CONVERT(nvarchar(10), ty.scale) + N')'
           WHEN base.name IN ('datetime2','datetimeoffset','time') THEN N'(' + CONVERT(nvarchar(10), ty.scale) + N')'
           WHEN base.name = 'float' THEN N'(' + CONVERT(nvarchar(10), ty.precision) + N')'
           ELSE N'' END
         + CASE WHEN ty.is_nullable = 1 THEN N' NULL;' ELSE N' NOT NULL;' END
       END AS definition
FROM sys.types ty
JOIN sys.schemas s ON s.schema_id = ty.schema_id
LEFT JOIN sys.types base ON base.user_type_id = ty.system_type_id AND base.system_type_id = ty.system_type_id
WHERE ty.is_user_defined = 1
ORDER BY s.name, ty.name;

SELECT s.name AS schema_name, o.name AS object_name, i.name AS index_name,
       CASE WHEN i.type IN (1, 2) AND i.data_space_id = ds.data_space_id AND ds.type = 'FG' THEN
         N'CREATE ' + CASE WHEN i.is_unique = 1 THEN N'UNIQUE ' ELSE N'' END + (i.type_desc COLLATE DATABASE_DEFAULT)
         + N' INDEX ' + (QUOTENAME(i.name) COLLATE DATABASE_DEFAULT) + N' ON '
         + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(o.name) COLLATE DATABASE_DEFAULT)
         + N' (' + (key_columns.definition COLLATE DATABASE_DEFAULT) + N')'
         + COALESCE(N' INCLUDE (' + (included.definition COLLATE DATABASE_DEFAULT) + N')', N'')
         + COALESCE(N' WHERE ' + (i.filter_definition COLLATE DATABASE_DEFAULT), N'')
         + N' ON ' + (QUOTENAME(ds.name) COLLATE DATABASE_DEFAULT) + N';'
         + CASE WHEN i.is_disabled = 1 THEN NCHAR(10) + N'ALTER INDEX ' + (QUOTENAME(i.name) COLLATE DATABASE_DEFAULT)
           + N' ON ' + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(o.name) COLLATE DATABASE_DEFAULT)
           + N' DISABLE;' ELSE N'' END
       END AS definition
FROM sys.indexes i
JOIN sys.objects o ON o.object_id = i.object_id
JOIN sys.schemas s ON s.schema_id = o.schema_id
LEFT JOIN sys.data_spaces ds ON ds.data_space_id = i.data_space_id
CROSS APPLY (
    SELECT STRING_AGG(CONVERT(nvarchar(max), (QUOTENAME(c.name) COLLATE DATABASE_DEFAULT)
        + CASE WHEN ic.is_descending_key = 1 THEN N' DESC' ELSE N' ASC' END), N', ')
        WITHIN GROUP (ORDER BY ic.key_ordinal) AS definition
    FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.key_ordinal > 0
) key_columns
CROSS APPLY (
    SELECT STRING_AGG(CONVERT(nvarchar(max), QUOTENAME(c.name) COLLATE DATABASE_DEFAULT), N', ')
        WITHIN GROUP (ORDER BY ic.index_column_id) AS definition
    FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 1
) included
WHERE o.is_ms_shipped = 0 AND o.type IN ('U','V') AND i.index_id > 0 AND i.is_hypothetical = 0
  AND i.is_primary_key = 0 AND i.is_unique_constraint = 0
ORDER BY s.name, o.name, i.name;

SELECT s.name AS schema_name, sy.name AS object_name,
       N'CREATE SYNONYM ' + (QUOTENAME(s.name) COLLATE DATABASE_DEFAULT) + N'.' + (QUOTENAME(sy.name) COLLATE DATABASE_DEFAULT)
       + N' FOR ' + (sy.base_object_name COLLATE DATABASE_DEFAULT) + N';' AS definition
FROM sys.synonyms sy
JOIN sys.schemas s ON s.schema_id = sy.schema_id
WHERE sy.is_ms_shipped = 0
ORDER BY s.name, sy.name;
