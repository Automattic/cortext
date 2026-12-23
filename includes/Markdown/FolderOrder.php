<?php
/**
 * Keeps in the folder the order things have in Cortext.
 *
 * A hidden file (`Folder::ORDER`) in a document's folder lists its subpages,
 * and its rows when it's a collection; the one at the root lists the top
 * pages, and the one with some templates lists those. Each line is a UUID
 * and, for people, a title:
 *
 *     9e94629a-4a9d-4c0e-9d5e-0a1f5c1b7d11 Ideas
 *
 * There's a file only when the order isn't the one things have without it:
 * by creation, or the newest first for templates. The same goes for what a
 * file doesn't list, which comes after the rest (before it, for templates).
 *
 * The file never takes anything away: a line that's missing or can't be
 * read says nothing, and Cortext writes it again. When both sides changed
 * the order, what moved in the file moves in Cortext too, and the rest stays
 * as it is there. So there's no conflict to ask about, and doing it twice
 * changes nothing.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Template;
use Cortext\Rest\RowsManualOrder;
use Cortext\Sync\Identity;
use Cortext\Taxonomy\TraitTaxonomy;

final class FolderOrder {

	/**
	 * Goes before the ID of the page or collection (0 at the root) in an
	 * option with its order file's `hash` when it was last looked at, and the
	 * UUIDs it had for each list (`seen`).
	 */
	private const OPTION = 'cortext_markdown_folder_order_';

	/**
	 * On a document or template a file made: whose list it still has no
	 * place in, as `place_name()` says it.
	 */
	public const UNPLACED = '_cortext_file_unplaced';

	private const LINE = '/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\s+(.*))?$/i';

	public function __construct( private FolderPaths $paths ) {}

	/**
	 * How a list's owner goes in `UNPLACED` and in the option.
	 *
	 * @param int    $owner Document ID, or 0 at the root.
	 * @param string $what  `Folder::ORDER` or `Folder::TEMPLATES`.
	 */
	public static function place_name( int $owner, string $what ): string {
		return ( Folder::TEMPLATES === $what ? 't' : '' ) . $owner;
	}

	/**
	 * Path of an order file.
	 *
	 * @param int    $owner Document ID, or 0 at the root.
	 * @param string $what  `Folder::ORDER` or `Folder::TEMPLATES`.
	 */
	private function path( int $owner, string $what ): string {
		$dir = 0 === $owner ? '' : FolderPaths::stem( $this->paths->stored( $owner ) ) . '/';
		return $dir . ( Folder::TEMPLATES === $what ? Folder::TEMPLATES . '/' : '' ) . Folder::ORDER;
	}

	/**
	 * Forgets what an order file had.
	 *
	 * @param int|null $owner Document ID, or null for all of them.
	 */
	public static function forget( ?int $owner = null ): void {
		global $wpdb;
		$names = null === $owner
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by prefix.
			? $wpdb->get_col( $wpdb->prepare( "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s", $wpdb->esc_like( self::OPTION ) . '%' ) )
			: array( self::OPTION . self::place_name( $owner, Folder::ORDER ), self::OPTION . self::place_name( $owner, Folder::TEMPLATES ) );
		array_map( 'delete_option', $names );
	}

	/**
	 * Whether an order file isn't as it was when last looked at.
	 *
	 * @param int    $owner Document ID, or 0 at the root.
	 * @param string $what  `Folder::ORDER` or `Folder::TEMPLATES`.
	 */
	public function has_changed( int $owner, string $what ): bool {
		$known = (array) get_option( self::OPTION . self::place_name( $owner, $what ), array() );
		return ( $known['hash'] ?? '' ) !== Folder::fingerprint( $this->path( $owner, $what ) );
	}

	/**
	 * Owners whose order file was there when last looked at.
	 *
	 * @return array<int,array{0:int,1:string}> Owner and kind.
	 */
	public static function known(): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by prefix.
		$names = $wpdb->get_col( $wpdb->prepare( "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s", $wpdb->esc_like( self::OPTION ) . '%' ) );
		return array_map(
			static function ( string $name ): array {
				$place = substr( $name, strlen( self::OPTION ) );
				return array( (int) ltrim( $place, 't' ), str_starts_with( $place, 't' ) ? Folder::TEMPLATES : Folder::ORDER );
			},
			$names
		);
	}

	/**
	 * Brings an order file and Cortext together.
	 *
	 * @param int    $owner Document ID, or 0 at the root.
	 * @param string $what  `Folder::ORDER` for its subpages and rows,
	 *                      `Folder::TEMPLATES` for its templates.
	 * @return string What happened: applied, written, unchanged or failed.
	 */
	public function sync( int $owner, string $what ): string {
		$path     = $this->path( $owner, $what );
		$contents = Folder::read( $path );
		if ( null === $contents && Folder::exists( $path ) ) {
			return 'failed';
		}
		$option = self::OPTION . self::place_name( $owner, $what );
		$known  = (array) get_option( $option, array() );
		$lists  = $this->lists( $owner, $what );
		$file   = $this->read( (string) $contents, array_merge( ...array_values( $lists ) ) );
		$status = 'unchanged';
		$write  = $file['is_damaged'];
		$seen   = array();
		$lines  = array();

		foreach ( $lists as $list => $items ) {
			// A page that's also a row of the collection it's in is listed
			// twice, the second time among the subpages.
			$listed = array_filter( $file['uuids'], static fn( string $uuid ): bool => isset( $items[ $uuid ] ) );
			if ( 'pages' === $list ) {
				foreach ( array_keys( array_filter( $items, static fn( array $item ): bool => $item['is_twice'] ) ) as $uuid ) {
					$at = array_keys( $listed, $uuid, true );
					if ( isset( $at[1] ) ) {
						unset( $listed[ $at[0] ] );
					}
				}
			}
			$listed = array_values( array_unique( $listed ) );
			$now    = array_keys( $items );
			$wanted = self::combine( (array) ( $known['seen'][ $list ] ?? array() ), $listed, $items );
			if ( $wanted !== $now && $this->put( $list, $owner, $wanted, $items, array() !== $listed ) ) {
				$status = 'applied';
				$now    = $wanted;
			}
			$new = array_filter( $items, static fn( array $item ): bool => $item['is_new'] );
			if ( array() !== $new ) {
				self::placed( $owner, $what, array_column( $new, 'id' ) );
			}

			$shown = array_values( array_filter( $now, static fn( string $uuid ): bool => $items[ $uuid ]['is_shown'] ) );
			if ( 'rows' === $list && array() === $listed && ! ( new RowsManualOrder() )->is_seeded( $owner ) ) {
				// Nobody sorted them, so there's nothing to keep.
				$shown = array();
			} elseif ( self::implied( $listed, array_intersect_key( $items, array_flip( $shown ) ), $list ) !== $shown ) {
				$write  = true;
				$listed = $shown;
			}
			$seen[ $list ] = $listed;
			foreach ( $listed as $uuid ) {
				$title   = trim( (string) preg_replace( '/\s+/u', ' ', $items[ $uuid ]['title'] ) );
				$lines[] = array( $uuid, trim( $uuid . ' ' . $title ) );
			}
		}

		if ( $write ) {
			// Lines about documents that aren't here yet keep their place.
			$known_before = array_flip( array_merge( array(), ...array_values( (array) ( $known['seen'] ?? array() ) ) ) );
			$output       = self::with_unknown( $lines, array_filter( $file['unknown'], static fn( array $line ): bool => ! isset( $known_before[ $line[0] ] ) ) );
			if ( $output !== (string) $contents ) {
				$written = '' === $output ? $this->take_away( $path ) : Folder::write( $path, $output, null === $contents ? '' : sha1( $contents ) );
				if ( 'written' !== $written ) {
					return 'changed' === $written ? $this->sync( $owner, $what ) : 'failed';
				}
				$contents = '' === $output ? null : $output;
				$status   = 'unchanged' === $status ? 'written' : $status;
			}
		}
		if ( null === $contents ) {
			delete_option( $option );
		} else {
			update_option(
				$option,
				array(
					'hash' => sha1( $contents ),
					'seen' => $seen,
				),
				false
			);
		}
		return $status;
	}

	/**
	 * Takes away an order file with nothing left to list.
	 *
	 * @param string $path Path in the folder.
	 */
	private function take_away( string $path ): string {
		Folder::delete( $path );
		return Folder::exists( $path ) ? 'failed' : 'written';
	}

	/**
	 * What an order file says.
	 *
	 * @param string                            $contents File contents.
	 * @param array<string,array<string,mixed>> $items    Everything it can
	 *                                                    list, by UUID.
	 * @return array{uuids:string[],unknown:array<int,array{0:string,1:string,2:string}>,is_damaged:bool}
	 *         `unknown` has the lines of UUIDs nothing in Cortext has: UUID,
	 *         line, and the UUID listed before it.
	 */
	private function read( string $contents, array $items ): array {
		$uuids      = array();
		$others     = array();
		$is_damaged = false;
		$count      = array();
		$last       = '';
		// A folder's page has no file to keep its UUID in, so a rebuild gives
		// it another. Its title tells.
		$folders = array_flip( array_map( static fn( array $item ): string => $item['title'], array_filter( $items, static fn( array $item ): bool => $item['is_folder'] ) ) );
		foreach ( preg_split( '/\r\n|\r|\n/', (string) preg_replace( '/^\x{FEFF}/u', '', $contents ) ) as $line ) {
			if ( '' === trim( $line ) ) {
				continue;
			}
			if ( ! preg_match( self::LINE, trim( $line ), $found ) ) {
				// Like the marks of a merge Git couldn't do.
				$is_damaged = true;
				continue;
			}
			$uuid = strtolower( $found[1] );
			if ( ! isset( $items[ $uuid ] ) ) {
				$uuid = $folders[ $found[2] ?? '' ] ?? $uuid;
			}
			if ( isset( $items[ $uuid ] ) ) {
				$count[ $uuid ] = ( $count[ $uuid ] ?? 0 ) + 1;
				$is_damaged     = $is_damaged || $count[ $uuid ] > ( $items[ $uuid ]['is_twice'] ? 2 : 1 );
				$uuids[]        = $uuid;
				$last           = $uuid;
			} else {
				$others[ $uuid ] = array( $uuid, trim( $line ), $last );
			}
		}
		// What's in the trash or moved elsewhere has nothing to say here, and
		// would if it came back.
		$elsewhere  = self::existing( array_keys( $others ) );
		$others     = array_diff_key( $others, array_flip( $elsewhere ) );
		$is_damaged = $is_damaged || array() !== $elsewhere;
		return array(
			'uuids'      => $uuids,
			'unknown'    => array_values( $others ),
			'is_damaged' => $is_damaged,
		);
	}

	/**
	 * The UUIDs among some that something in Cortext has.
	 *
	 * @param string[] $uuids UUIDs.
	 * @return string[]
	 */
	private static function existing( array $uuids ): array {
		global $wpdb;
		$found = array();
		foreach ( array_chunk( $uuids, 500 ) as $chunk ) {
			$marks = implode( ',', array_fill( 0, count( $chunk ), '%s' ) );
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders -- Placeholders only.
			array_push( $found, ...$wpdb->get_col( $wpdb->prepare( "SELECT meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value IN ( {$marks} )", Identity::META_KEY, ...$chunk ) ) );
		}
		return $found;
	}

	/**
	 * The order Cortext should have: its own, with what moved in the file
	 * since it was last looked at moved too, and new things where the file
	 * has them or, when it doesn't, where they'd be without one.
	 *
	 * @param string[]                          $seen   UUIDs the file had.
	 * @param string[]                          $listed UUIDs it has.
	 * @param array<string,array<string,mixed>> $items  Items in Cortext's
	 *                                                  order, by UUID.
	 * @return string[]
	 */
	private static function combine( array $seen, array $listed, array $items ): array {
		$was   = array_flip( $seen );
		$still = self::in_order( array_values( array_filter( $listed, static fn( string $uuid ): bool => isset( $was[ $uuid ] ) && ! $items[ $uuid ]['is_new'] ) ), $was );
		$after = array( '' => array() );
		$last  = '';
		foreach ( $listed as $uuid ) {
			if ( isset( $still[ $uuid ] ) ) {
				$last = $uuid;
			} else {
				$after[ $last ][] = $uuid;
			}
		}
		$moved  = array_flip( array_merge( ...array_values( $after ) ) );
		$wanted = $after[''];
		$new    = array();
		foreach ( $items as $uuid => $item ) {
			if ( isset( $moved[ $uuid ] ) ) {
				continue;
			}
			if ( $item['is_new'] ) {
				$new[ $uuid ] = $item;
				continue;
			}
			$wanted[] = $uuid;
			array_push( $wanted, ...( $after[ $uuid ] ?? array() ) );
		}
		$new = self::by_creation( $new );
		return array() !== $items && reset( $items )['is_newest_first'] ? array_merge( $new, $wanted ) : array_merge( $wanted, $new );
	}

	/**
	 * The most UUIDs of a list that kept their order from before: the rest
	 * are the ones that moved.
	 *
	 * @param string[]          $uuids UUIDs in their order now.
	 * @param array<string,int> $was   Place each had.
	 * @return array<string,true>
	 */
	private static function in_order( array $uuids, array $was ): array {
		// Longest increasing subsequence: `$ends` has where the best run of
		// each length ends, and `$before` what comes before each.
		$ends   = array();
		$before = array();
		foreach ( $uuids as $at => $uuid ) {
			$low  = 0;
			$high = count( $ends );
			while ( $low < $high ) {
				$middle = intdiv( $low + $high, 2 );
				if ( $was[ $uuids[ $ends[ $middle ] ] ] < $was[ $uuid ] ) {
					$low = $middle + 1;
				} else {
					$high = $middle;
				}
			}
			$before[ $at ] = $low > 0 ? $ends[ $low - 1 ] : null;
			$ends[ $low ]  = $at;
		}
		$kept = array();
		for ( $at = array() === $ends ? null : end( $ends ); null !== $at; $at = $before[ $at ] ) {
			$kept[ $uuids[ $at ] ] = true;
		}
		return $kept;
	}

	/**
	 * The order a file gives, with what it doesn't list in its place.
	 *
	 * @param string[]                          $listed UUIDs it lists.
	 * @param array<string,array<string,mixed>> $items  What there is, by UUID.
	 * @param string                            $kind   List.
	 * @return string[]
	 */
	private static function implied( array $listed, array $items, string $kind ): array {
		$listed = array_values( array_filter( $listed, static fn( string $uuid ): bool => isset( $items[ $uuid ] ) ) );
		$rest   = self::by_creation( array_diff_key( $items, array_flip( $listed ) ) );
		return 'templates' === $kind ? array_merge( $rest, $listed ) : array_merge( $listed, $rest );
	}

	/**
	 * UUIDs of some items by when they were created, the way their list has
	 * them without a file.
	 *
	 * @param array<string,array<string,mixed>> $items Items, by UUID.
	 * @return string[]
	 */
	private static function by_creation( array $items ): array {
		// A draft gets its date when it's published.
		$key   = static fn( array $item, string $uuid ): string => ( str_starts_with( $item['created'], '0000' ) ? '9999' : $item['created'] ) . $uuid;
		uksort( $items, static fn( string $a, string $b ): int => strcmp( $key( $items[ $a ], $a ), $key( $items[ $b ], $b ) ) );
		$uuids = array_keys( $items );
		return array() !== $items && reset( $items )['is_newest_first'] ? array_reverse( $uuids ) : $uuids;
	}

	/**
	 * An order file's contents, with the lines of UUIDs nobody has after the
	 * ones they followed.
	 *
	 * @param array<int,array{0:string,1:string}>          $lines   UUID and line.
	 * @param array<int,array{0:string,1:string,2:string}> $unknown See `read()`.
	 */
	private static function with_unknown( array $lines, array $unknown ): string {
		$after = array();
		foreach ( $unknown as list( , $line, $last ) ) {
			$after[ $last ][] = $line;
		}
		$out = $after[''] ?? array();
		unset( $after[''] );
		foreach ( $lines as list( $uuid, $line ) ) {
			$out[] = $line;
			array_push( $out, ...( $after[ $uuid ] ?? array() ) );
			unset( $after[ $uuid ] );
		}
		$out = array_merge( $out, ...array_values( $after ) );
		return array() === $out ? '' : implode( "\n", $out ) . "\n";
	}

	/**
	 * What an order file can list, in Cortext's order: a document's subpages
	 * and a collection's rows, or templates.
	 *
	 * @param int    $owner Document ID, or 0 at the root.
	 * @param string $what  `Folder::ORDER` or `Folder::TEMPLATES`.
	 * @return array<string,array<string,array<string,mixed>>> Lists, with
	 *         their items by UUID.
	 */
	private function lists( int $owner, string $what ): array {
		global $wpdb;
		$place = self::place_name( $owner, $what );
		if ( Folder::TEMPLATES === $what ) {
			$where = $wpdb->prepare( 'p.post_type = %s AND ', Template::POST_TYPE ) . FolderTemplates::where( $owner );
			return array( 'templates' => $this->items( '', $where, 'p.menu_order', $place, FolderTemplates::META ) );
		}

		$lists = array();
		if ( $owner > 0 && Document::is_collection( $owner ) ) {
			$lists['rows'] = $this->items( "INNER JOIN {$wpdb->term_relationships} r ON r.object_id = p.ID", $wpdb->prepare( 'r.term_taxonomy_id = %d AND p.post_type = %s', TraitTaxonomy::term_taxonomy_id_for_trait( $owner ), Document::POST_TYPE ), 'r.term_order', $place, FolderPaths::META );
		}
		$lists['pages'] = $this->items( '', $wpdb->prepare( "p.post_parent = %d AND p.post_type = %s AND NOT EXISTS ( SELECT 1 FROM {$wpdb->postmeta} o WHERE o.post_id = p.ID AND o.meta_key = %s )", $owner, Document::POST_TYPE, DocumentPlacement::OUTSIDE_TREE_META ), 'p.menu_order', $place, FolderPaths::META );
		foreach ( array_keys( array_intersect_key( $lists['pages'], $lists['rows'] ?? array() ) ) as $uuid ) {
			$lists['pages'][ $uuid ]['is_twice'] = true;
			$lists['rows'][ $uuid ]['is_twice']  = true;
		}
		return $lists;
	}

	/**
	 * The items of a list, in Cortext's order. One without a file isn't
	 * shown: the folder's owner can't open it.
	 *
	 * @param string $join   SQL joining another table.
	 * @param string $where  Prepared SQL for `WHERE`.
	 * @param string $column Column with their place.
	 * @param string $place  Whose list, as `place_name()` says it.
	 * @param string $file   Meta key of what has a file.
	 * @return array<string,array<string,mixed>> Items by UUID.
	 */
	private function items( string $join, string $where, string $column, string $place, string $file ): array {
		global $wpdb;
		$is_newest_first = FolderTemplates::META === $file;
		$order           = $is_newest_first ? 'DESC' : 'ASC';
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- `$where` is prepared, and the rest are columns.
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT p.ID AS id, p.post_title AS title, p.post_date_gmt AS created, {$column} AS place, u.meta_value AS uuid, f.meta_id AS file, n.meta_id AS new, d.meta_id AS folder
				FROM {$wpdb->posts} p {$join}
				LEFT JOIN {$wpdb->postmeta} u ON u.post_id = p.ID AND u.meta_key = %s
				LEFT JOIN {$wpdb->postmeta} f ON f.post_id = p.ID AND f.meta_key = %s
				LEFT JOIN {$wpdb->postmeta} n ON n.post_id = p.ID AND n.meta_key = %s AND n.meta_value = %s
				LEFT JOIN {$wpdb->postmeta} d ON d.post_id = p.ID AND d.meta_key = %s
				WHERE {$where} AND p.post_status NOT IN ( 'trash', 'auto-draft' )
				ORDER BY {$column}, p.ID {$order}",
				Identity::META_KEY,
				$file,
				self::UNPLACED,
				$place,
				FolderSync::FOLDER_ONLY
			)
		);
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$items = array();
		foreach ( $rows as $row ) {
			$uuid           = $row->uuid ?? (string) ( new Identity() )->ensure_post_uuid( (int) $row->id );
			$items[ $uuid ] = array(
				'id'              => (int) $row->id,
				'title'           => (string) $row->title,
				'created'         => (string) $row->created,
				'place'           => (int) $row->place,
				'is_shown'        => null !== $row->file,
				'is_new'          => null !== $row->new,
				'is_folder'       => null !== $row->folder,
				'is_twice'        => false,
				'is_newest_first' => $is_newest_first,
			);
		}
		return $items;
	}

	/**
	 * Puts a list in an order, if the folder's owner may.
	 *
	 * @param string                            $kind   List.
	 * @param int                               $owner  Document ID, or 0.
	 * @param string[]                          $wanted UUIDs in their order.
	 * @param array<string,array<string,mixed>> $items  Items, by UUID.
	 * @param bool                              $by_hand Whether someone gave
	 *                                                   it.
	 * @return bool Whether it did.
	 */
	private function put( string $kind, int $owner, array $wanted, array $items, bool $by_hand ): bool {
		global $wpdb;
		$user   = Folder::owner();
		$places = array();
		foreach ( $wanted as $index => $uuid ) {
			// Rows leave room between them, for the next one dragged in.
			$place = 'rows' === $kind ? RowsManualOrder::ORDER_STEP * ( $index + 1 ) : $index;
			if ( $items[ $uuid ]['place'] !== $place ) {
				$places[ $items[ $uuid ]['id'] ] = $place;
			}
		}
		foreach ( 'rows' === $kind ? array( $owner ) : array_keys( $places ) as $id ) {
			if ( $user > 0 && ! user_can( $user, 'edit_post', $id ) ) {
				return false;
			}
		}
		Folder::whole(
			static function () use ( $kind, $owner, $places, $by_hand, $wpdb ): void {
				$tt_id = 'rows' === $kind ? TraitTaxonomy::term_taxonomy_id_for_trait( $owner ) : 0;
				foreach ( $places as $id => $place ) {
					if ( $tt_id > 0 ) {
						TraitTaxonomy::set_member_order( $id, $tt_id, $place );
						continue;
					}
					// Only the column: moving something isn't editing it.
					// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- As `Templates::reorder()` does.
					$wpdb->update( $wpdb->posts, array( 'menu_order' => $place ), array( 'ID' => $id ) );
					clean_post_cache( $id );
				}
				if ( $tt_id > 0 && $by_hand ) {
					RowsManualOrder::mark_seeded( $owner );
				}
			}
		);
		return true;
	}

	/**
	 * Notes that something a file made has no place yet in the lists it's in.
	 *
	 * @param int    $id    Document or template ID.
	 * @param int    $owner Document ID, or 0 at the root.
	 * @param string $what  `Folder::ORDER` or `Folder::TEMPLATES`.
	 */
	public static function unplace( int $id, int $owner, string $what ): void {
		$place = self::place_name( $owner, $what );
		if ( ! in_array( $place, get_post_meta( $id, self::UNPLACED, false ), true ) ) {
			add_post_meta( $id, self::UNPLACED, $place );
		}
	}

	/**
	 * Notes that they have it now.
	 *
	 * @param int    $owner Document ID, or 0 at the root.
	 * @param string $what  `Folder::ORDER` or `Folder::TEMPLATES`.
	 * @param int[]  $ids   Document or template IDs.
	 */
	private static function placed( int $owner, string $what, array $ids ): void {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- All at once.
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value = %s", self::UNPLACED, self::place_name( $owner, $what ) ) );
		wp_cache_delete_multiple( $ids, 'post_meta' );
	}
}
