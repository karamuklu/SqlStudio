# Changelog

All notable changes to this project will be documented here. The project follows Semantic Versioning.

## [Unreleased]

## [0.2.56]

- Resolve correlated aliases and diagnose invalid columns in INSERT SELECT statements inside SQL blocks.

## [0.2.55]

- Open the active customer profile and connect directly by double-clicking a saved connection.

## [0.2.54] - 2026-12-28

- Open trigger definitions in ALTER mode.
- Execute GO-separated SQL batches on the same desktop connection.
- Default connection list sorting to A–Z.
- Show full SQL routine parameter names inline and include EXEC procedure calls.

## [0.2.53]

- Show object and SQL content index status and search for each database in Object Explorer.

## [0.2.52] - 2026-12-24

- Refresh database objects from Object Explorer without reloading the workspace.
- Sort connection profiles by name without modifying their saved order.
- Inspect data and log file paths, sizes, and growth settings for the active database.

## [0.2.51] - 2026-12-21

- Toggle the results panel with Ctrl+R (Cmd+R on macOS); keep it visible on query failure.
- Open view definitions in ALTER mode, including CREATE OR ALTER definitions.

- Open Messages on query failures, even when SQL Server returned partial results.
- Show server error number, line, severity and original details, including a localized explanation of error 512.

## [0.2.50] - 2026-12-19

- Organize schema dumps by connection, database and snapshot with a configurable root and manifest.
- Preview and filter missing definitions and open saved folders.
- Replace STRING_AGG catalog concatenation and include standard table-valued types.

## [0.2.49] - 2026-12-19

- Prepare SQL Agent job, T-SQL step and daily schedule management scripts for review in the editor.
- Add a table designer with create, add, alter and drop column scripts bound to the selected database.

## [0.2.48] - 2026-12-19

- Complete projected columns from derived tables and CTEs; validate aliases in UNION branches.
- Inspect object dependencies and foreign key relationships from Object Explorer.

## [0.2.47] - 2026-12-19

- Validate nested SELECT aliases with correlated scope and alias shadowing.
- Show SQL Agent job schedules and next scheduled run.

## [0.2.46] - 2026-12-19

- Show live errors for unknown aliases and columns in flat SELECT statements.
- Browse SQL Agent run history and job step definitions.

## [0.2.45] - 2026-12-17

- Preview individual schema scripts and export grouped folders locally or to a private GitHub repository.

## [0.2.44] - 2026-12-17

- Show all returned grid rows by default with virtual scrolling and put pagination in the results toolbar.
- List recent Extended Events ring buffer events and SQL Agent job outcomes.

## [0.2.43] - 2026-12-17

- Keep result row numbers visible and fit columns to page contents.
- Add a read-only SQL Server Activity Monitor.

## [0.2.42] - 2026-12-17

- Search SQL definitions, filter database object groups, and ignore line whitespace in comparisons.

## [0.2.41] - 2026-12-16

- Run matching read-only MCP requests without a dialog during enabled sessions.

## [0.2.40] - 2026-12-15

- Compact result rows and filter instantly using a searchable value checklist with counts.

## [0.2.39] - 2026-12-15

- Let the results panel divider move up to the available editor space.

## [0.2.38] - 2026-12-15

- Suggest same-name JOIN column pairs and complete GROUP BY when selecting a projected field.

## [0.2.37] - 2026-12-15

- Show SQL column types in results and soften grid separators.
- Keep column filters active when they match no rows.
- Toggle the Object Explorer from the toolbar.

## [0.2.36] - 2026-12-15

- Filter stored procedures as you type in Object Explorer.

## [0.2.35] - 2026-12-15

- Resize result grid columns by dragging header dividers.

## [0.2.34] - 2026-12-13

- Hide boxes around invisible characters in SQL query indentation.

## [0.2.33] - 2026-12-10

- Fix result grid column dragging in the desktop webview.
- Display pasted non-breaking spaces without Unicode highlight boxes.

## [0.2.32] - 2026-12-10

- Close query tabs with the middle mouse button and configure minimap visibility.
- Clear value filters when the last selected value is unchecked.
- Resolve function signatures from the database named in a three-part identifier.

## [0.2.31] - 2026-12-10

- Convert selected SQL editor lines to a text or raw-value IN list.
- Open local SQL files and download copies of queries.
- Compare exported SQL schemas side by side, and show the minimap only when the editor scrolls vertically.
- Export filtered, visible result grid data to CSV, JSON and Excel XML.

## [0.2.30] - 2026-12-10

- Run only the current statement when comments separate queries.

## [0.2.29] - 2026-12-10

- Complete routine variables, show full function signatures, and mark unmatched SQL delimiters.
- Search all result rows and scroll or reorder grid columns.

## [0.2.28] - 2026-12-08

- Handle the SQL formatting shortcut in the query editor and add a context menu action.
- Keep local query snapshots and compare versions side by side.

## [0.2.27] - 2026-12-08

- Decode SQL Server CP850 text in query results, including legacy sort ID 42.

## [0.2.26] - 2026-12-08

- Return Unicode object metadata for databases using legacy SQL Server collations.

## [0.2.25] - 2026-12-07

- Stage result grid edits with Enter and save the focused row with Ctrl+Enter.

## [0.2.24] - 2026-12-07

- Keep the active database with each SQL tab.
- Show estimated SQL Server execution plans.
- Format T-SQL with Ctrl+Alt+L.

## [0.2.23] - 2026-12-07

- Add a local MCP server for individually approved read-only SQL requests.

## [0.2.22] - 2026-12-06

- Filter result columns by multiple distinct values using a searchable checklist.

## [0.2.21] - 2026-12-06

- Fix mouse-wheel scrolling in the column picker.
- Select result row ranges with Shift.
- Show the full path of saved schema dumps.

## [0.2.20] - 2026-12-06

- Separate result column filtering, sorting, and selection.
- Add result grid selection, copy, CSV, and print actions.
- Insert multiple alias-qualified columns from the SQL editor.

## [0.2.19] - 2026-12-03

- Fix schema export when SQL Server catalog values use different collations.

## [0.2.18] - 2026-12-03

- Display each SQL Server result set in a separate grid with its own filters and pagination.
- Add a persistent grid font size preference under Options.
- Export SQL Server schema scripts and optionally send the snapshot to a private GitHub repository.

## [0.2.17] - 2026-12-02

- Select and run the current statement with Ctrl+Enter.
- Open functions and procedures as ALTER scripts and scope automatic aliases to each statement.

## [0.2.16] - 2026-12-02

- Build an Intel macOS disk image and updater bundle alongside the Windows installers.

## [0.2.15] - 2026-12-02

- Share the Explorer database filter with the query database selector.
- Start in light mode and render large query results in pages.

## [0.2.14] - 2026-12-02

- Run selected SQL with Ctrl+Enter, F5 or the Run button.
- Load completion columns independently and report the active database on query errors.

## [0.2.13] - 2026-12-02

- Filter Object Explorer databases with a searchable, per-connection selection.

## [0.2.12] - 2026-12-02

- Show SQL Server function parameter names inline in the editor.
- Run selected SQL with F5 and distinguish query errors from connection errors.

## [0.2.11] - 2026-12-01

- Append collision-free aliases when accepting table completions.
- Edit result cells locally and show totals for the selected filtered column.

## [0.2.10] - 2026-12-01

- Qualify column completions with their query alias and number duplicate automatic aliases.

## [0.2.9] - 2026-12-01

- Add local query favorites and result column visibility controls.
- Improve IntelliSense matching and add SQL Server type and declared variable suggestions.

## [0.2.8] - 2026-12-01

### Fixed

- Resolve aliases immediately following bracketed table names.
- Dismiss suggestions after automatic aliases and keep wide result tables horizontally scrollable.

## [0.2.7] - 2026-12-01

### Fixed

- Open trigger definitions in a query tab on double-click.
- Preserve spaces and Unicode in table aliases and bracket identifiers when inserting completions.

## [0.2.6] - 2026-12-01

### Fixed

- Load columns, indexes and triggers on SQL Server databases with mixed catalog collations.
- Use SQL completions in every query tab and suppress document word suggestions.

## [0.2.5] - 2026-12-01

### Fixed

- Object Explorer metadata queries now preserve SQL whitespace and load database objects correctly
- Alias IntelliSense resolves live columns from the aliased table, including schema-qualified and bracketed aliases
- Metadata result types are normalized for reliable SQL Server decoding

## [0.2.4] - 2026-11-25

### Added

- Ctrl+B opens the live SQL definition for procedures, functions, views and triggers
- IntelliSense now suggests live tables, views, procedures, functions and alias columns from the active database

### Fixed

- Object Explorer no longer times out by eagerly loading every column in large databases
- Table and view details are loaded only when expanded, with visible retry errors

## [0.2.3] - 2026-11-25

### Added

- Object Explorer now lists every database available on the connected SQL Server
- Tables expose Columns, Keys, Indexes and Triggers as expandable child groups
- Views expose their Columns as an expandable child group

### Changed

- Object Explorer category and child labels are now consistently English
- Changing the active query database from the toolbar opens and loads that database in Object Explorer
- Database metadata is loaded lazily and cached independently for responsive servers with many databases

## [0.2.2] - 2026-11-25

### Added

- Live Object Explorer for tables, views, stored procedures and functions
- Real SQL query execution from the editor with F5 and dynamic result columns
- Query progress, timing, messages and a 100,000-row safety limit

### Fixed

- Selected connection now remains the active session after closing the connection dialog
- Database selection now refreshes the Object Explorer instead of showing prototype data
- The Run button now executes the current editor contents against the selected database

## [0.2.0] - 2026-11-24

### Added

- Native SQL Server connection profiles, testing, database discovery and OS keychain storage
- Signed in-app updates backed by GitHub Releases

### Fixed

- Named SQL Server instance parsing for `SUNUCU\\INSTANCE`
- Console window appearing beside the Windows desktop application
- Mock query tabs and sample SQL appearing at startup

## [0.1.0] - 2026-11-23

### Added

- Phase 1 Tauri and React application shell
- Prototype-faithful light and dark themes
- Mock Monaco editor and TanStack result grid
- Resizable Object Explorer and result panels
- Initial CI and Windows desktop build workflow
