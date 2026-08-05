# Use a local CLI with a separately authored maintenance skill

Papercuts is a local Bun, Incur, and SQLite CLI: ordinary agents receive only one short reporting instruction, while a manually authored maintenance skill owns clustering and ticketing guidance. MCP and Incur-generated skills are explicitly quarantined because Papercuts needs deterministic local commands, not a server protocol or a reporting skill; executable pre-dispatch refusal protects that separation despite Incur advertising those integrations in root help.
