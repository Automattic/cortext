<?php
/**
 * The names rows sort by in Person and Files properties.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\FieldValues\PersonGuests;

/**
 * The database keeps user and attachment IDs, and guests in a list it can't
 * read, so it can't order rows by the names people see. This reads them all
 * at once for a property, which belongs to one collection.
 */
final class RowsSortNames {

	/**
	 * Whether a property sorts by names from here. Who made or last edited a
	 * document is one user, which the database can order by.
	 *
	 * @param array $field Entry in RowsFilterQuery::field_schema_for().
	 */
	public static function has( array $field ): bool {
		return $field['id'] > 0 && in_array( $field['type'], array( 'person', 'files' ), true );
	}

	/**
	 * The name each row sorts by. Rows without one are left out.
	 *
	 * @param array $field Entry in the field schema, for which has() is true.
	 * @return array<int,string>
	 */
	public static function by_row( array $field ): array {
		return 'files' === $field['type'] ? self::first_files( $field['key'] ) : self::first_people( $field );
	}

	/**
	 * The alphabetically first person of each row, guests included.
	 *
	 * @param array $field Entry in the field schema.
	 * @return array<int,string>
	 */
	private static function first_people( array $field ): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- One read for the whole collection.
		$people = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT m.post_id AS id, u.display_name AS name FROM {$wpdb->postmeta} AS m INNER JOIN {$wpdb->users} AS u ON u.ID = CAST(m.meta_value AS UNSIGNED) WHERE m.meta_key = %s",
				$field['key']
			)
		);
		foreach ( RowsGroups::meta_values( PersonGuests::key( $field['id'] ) ) as $id => $stored ) {
			foreach ( PersonGuests::parse( $stored[0] ) as $guest ) {
				$people[] = (object) array(
					'id'   => $id,
					'name' => $guest['name'],
				);
			}
		}

		$first = array();
		foreach ( $people as $person ) {
			$name = self::comparable( $person->name );
			if ( '' !== $name && ( ! isset( $first[ $person->id ] ) || $name < $first[ $person->id ] ) ) {
				$first[ $person->id ] = $name;
			}
		}
		return $first;
	}

	/**
	 * The name of the file each row shows first, as its cell shows it:
	 * trashed ones don't count, and one without a file goes by its title.
	 *
	 * @param string $field_key Field key.
	 * @return array<int,string>
	 */
	private static function first_files( string $field_key ): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- One read for the whole collection.
		$files = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT m.post_id AS id, a.post_title AS title, f.meta_value AS path FROM {$wpdb->postmeta} AS m INNER JOIN {$wpdb->posts} AS a ON a.ID = CAST(m.meta_value AS UNSIGNED) LEFT JOIN {$wpdb->postmeta} AS f ON f.post_id = a.ID AND f.meta_key = '_wp_attached_file' WHERE m.meta_key = %s AND a.post_type = 'attachment' AND a.post_status <> 'trash' ORDER BY m.meta_id ASC",
				$field_key
			)
		);

		$first = array();
		foreach ( $files as $file ) {
			$first[ $file->id ] ??= self::comparable( '' === (string) $file->path ? $file->title : wp_basename( $file->path ) );
		}
		return array_filter( $first, 'strlen' );
	}

	/**
	 * A name without case or accents, as databases compare it.
	 *
	 * @param string $name Name.
	 */
	private static function comparable( string $name ): string {
		return mb_strtolower( remove_accents( $name ) );
	}
}
