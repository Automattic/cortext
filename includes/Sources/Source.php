<?php
/**
 * A place a synced collection gets its rows from.
 *
 * A source describes its properties, lists its rows a page at a time and
 * says whether a listing went through everything it has. `SyncRunner` does
 * the rest: it creates the properties, writes the rows and takes out the
 * ones the source no longer has.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sources;

defined( 'ABSPATH' ) || exit;

use WP_Error;

interface Source {

	/**
	 * Name of the source as people know it, like "GitHub issues".
	 */
	public function name(): string;

	/**
	 * Checks what someone asked to sync and returns it the way the source
	 * keeps it, or why it can't be synced.
	 *
	 * @param array $config  Settings from the request.
	 * @param int   $user_id User creating the collection.
	 * @return array|WP_Error
	 */
	public function check( array $config, int $user_id ): array|WP_Error;

	/**
	 * Whether the collection can sync for this user, which is false when the
	 * connection it syncs with is gone.
	 *
	 * @param array $config  Settings the collection was created with.
	 * @param int   $user_id User who created the collection.
	 */
	public function can_sync( array $config, int $user_id ): bool;

	/**
	 * What the collection shows it syncs, like "Automattic/cortext".
	 *
	 * @param array $config Settings the collection was created with.
	 */
	public function label( array $config ): string;

	/**
	 * Where the rows come from, or an empty string.
	 *
	 * @param array $config Settings the collection was created with.
	 */
	public function url( array $config ): string;

	/**
	 * Seconds after a sync before opening the collection syncs it again, or
	 * 0 when it never goes stale, as with a source that keeps its rows
	 * current as they change.
	 */
	public function stale_after(): int;

	/**
	 * The properties the source fills in, in order, as `{ key, name, type,
	 * options? }`. `key` ties a property to its field and never changes;
	 * `options` lists `{ value, label, color }` for a select. A property of
	 * type `parent` nests the rows as sub-items, under the row each one names
	 * in `parent`; its `children_name` names the property on the other side.
	 *
	 * @param array $config Settings the collection was created with.
	 * @return array[]
	 */
	public function schema( array $config ): array;

	/**
	 * The views a new collection starts with, as `{ title, type, fields,
	 * filters?, sort?, group? }`, naming properties by key. `filters` lists
	 * `[ key, operator, value ]`, `sort` is `[ key, direction ]`, and `group`
	 * is what a board's columns are. None leaves the usual table.
	 *
	 * @param array $config Settings the collection was created with.
	 * @return array[]
	 */
	public function views( array $config ): array;

	/**
	 * Whether only some people can see what it syncs where it comes from.
	 * Its documents can't be published then.
	 *
	 * @param array $config Settings the collection was created with.
	 */
	public function is_private( array $config ): bool;

	/**
	 * What identifies the row a web address opens, or null when the source
	 * has no row at that address. Addresses of the same row share a key.
	 *
	 * @param string $url A web address.
	 */
	public function row_key( string $url ): ?string;

	/**
	 * One page of rows.
	 *
	 * The first call gets `{ since, full }`: when the last complete sync
	 * started, as an ISO 8601 time or an empty string, and whether to list
	 * everything instead of what changed since. Later calls get the cursor
	 * the previous page returned.
	 *
	 * Each row is `{ id, title, values, edited_time, content?, url?, parent? }`:
	 * `values` by property key, `content` as block markup, or left out to keep
	 * the body as it is, `url` where the row opens in the source, and `parent`
	 * the address of the row it sits under, or an empty string. The page is `{ rows, cursor, complete }`: `cursor`
	 * is null on the last page, and `complete` says whether the listing
	 * went through everything the source has, so rows it didn't see were
	 * deleted there.
	 *
	 * @param array $config  Settings the collection was created with.
	 * @param int   $user_id User who created the collection.
	 * @param array $cursor  Where to go on from.
	 * @return array|WP_Error
	 */
	public function fetch( array $config, int $user_id, array $cursor ): array|WP_Error;
}
