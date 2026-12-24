<?php
/**
 * Which documents AI tools can reach in the desktop app.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Abilities;

defined( 'ABSPATH' ) || exit;

use Cortext\FieldValues\FieldValueIndex;
use Cortext\Formula\Materializer;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\Relations;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;
use WP_Query;

/**
 * Keeps documents away from AI tools: the ones the person hid from every tool,
 * and the ones outside what they chose for the tool that's asking. A document
 * takes the ones inside it and its sub-items along, and a collection takes its
 * documents.
 *
 * A hidden document can show up in many places: relations, rollups, formulas,
 * mentions, counts. Instead of checking each, this process reads the site
 * through views that don't have those documents, so nothing in it can come
 * across them. The rest of the app sees everything as usual.
 */
final class AiReach {

	/** On a document the person hid from AI tools. */
	public const HIDDEN_META = '_cortext_hidden_from_ai';

	/** A link's address up to the document's path, and the path. */
	private const ADDRESS = '/(\bhref=["\'][^"\']*[?&;]' . Document::POST_TYPE . '=)([^"\'&\#]+)/i';

	/**
	 * Documents the current message can't reach, as keys.
	 *
	 * @var array<int,true>
	 */
	private array $out_of_reach = array();

	/**
	 * The ones among them that stay without a name, as keys.
	 *
	 * @var array<int,true>
	 */
	private array $unnamed = array();

	/**
	 * Names in the addresses of those documents, as keys.
	 *
	 * @var array<string,true>
	 */
	private array $slugs = array();

	public function register(): void {
		if ( defined( 'CORTEXT_DESKTOP_MCP' ) && CORTEXT_DESKTOP_MCP ) {
			// Everything is registered, and no ability has run yet.
			add_action( 'init', array( $this, 'limit' ), PHP_INT_MAX );
		}
	}

	/** Leaves what's out of reach out of the current message. */
	public function limit(): void {
		// The app can save at any time. Reading the site as it was at one moment
		// keeps what's saved after working out the reach from slipping in.
		$pdo = $GLOBALS['wpdb']->dbh->get_connection()->get_pdo();
		$pdo->exec( 'BEGIN' );
		$hidden = self::hidden();
		$roots  = CORTEXT_DESKTOP_MCP_ROOTS;
		if ( array() === $hidden && null === $roots ) {
			$pdo->exec( 'COMMIT' );
			return;
		}

		$children           = self::children();
		$this->out_of_reach = self::out_of_reach( $hidden, $roots, $children );

		// A chosen document needs its collection to have properties, so that one
		// stays, without a name, icon or content and out of lists of documents.
		$unnamed = array();
		foreach ( TraitTaxonomy::all_trait_ids() as $collection_id ) {
			if (
				isset( $this->out_of_reach[ $collection_id ] )
				&& array() !== array_diff_key( array_flip( $children[ $collection_id ] ?? array() ), $this->out_of_reach )
			) {
				$unnamed[ $collection_id ] = true;
			}
		}

		$this->replace_tables( array_keys( $this->out_of_reach ), array_keys( $unnamed ) );
		$this->unnamed = $unnamed;
		wp_cache_flush();
		FieldValueIndex::flush_runtime_caches();

		add_filter( 'map_meta_cap', array( $this, 'deny' ), PHP_INT_MAX, 4 );
		if ( array() !== $unnamed ) {
			add_filter(
				'posts_where',
				static fn( string $where, WP_Query $query ): string => in_array( Document::POST_TYPE, (array) $query->get( 'post_type' ), true )
					? $where . " AND {$GLOBALS['wpdb']->posts}.ID NOT IN (SELECT id FROM cortext_ai_unnamed)"
					: $where,
				PHP_INT_MAX,
				2
			);
		}
		add_filter( 'get_post_metadata', array( self::class, 'read_formula' ), 10, 4 );
	}

	/**
	 * Denies opening a document out of reach.
	 *
	 * @param string[] $caps    Capabilities needed.
	 * @param string   $cap     Capability asked about.
	 * @param int      $user_id User.
	 * @param mixed[]  $args    The document's ID comes first.
	 * @return string[]
	 */
	public function deny( array $caps, string $cap, int $user_id, array $args ): array {
		$id = (int) ( $args[0] ?? 0 );
		return in_array( $cap, array( 'edit_post', 'read_post' ), true ) && isset( $this->out_of_reach[ $id ] ) && ! isset( $this->unnamed[ $id ] )
			? array( 'do_not_allow' )
			: $caps;
	}

	/**
	 * Calculates a formula from what's within reach. Its saved result could
	 * come from hidden documents.
	 *
	 * @param mixed  $value     Value from another filter.
	 * @param int    $object_id Document.
	 * @param string $meta_key  Key.
	 * @param bool   $single    Whether one value was asked for.
	 */
	public static function read_formula( mixed $value, int $object_id, string $meta_key, bool $single ): mixed {
		if ( null !== $value || ! preg_match( '/^field-(\d+)$/', $meta_key, $field ) || 'formula' !== get_post_meta( (int) $field[1], 'type', true ) ) {
			return $value;
		}
		$post   = get_post( $object_id );
		$result = $post instanceof WP_Post ? Materializer::formula_value( $post, (int) $field[1] ) : null;
		// Saved values are text.
		$result = is_scalar( $result ) ? (string) $result : $result;
		if ( null === $result || '' === $result ) {
			return $single ? '' : array();
		}
		return array( $result );
	}

	/**
	 * Takes the names of documents out of reach out of the mentions and links
	 * in another one's content.
	 *
	 * @param string|null $content Content.
	 */
	public function conceal( ?string $content ): ?string {
		if ( null === $content || ! str_contains( $content, '<a ' ) ) {
			return $content;
		}
		return preg_replace_callback(
			'#<a\s[^>]*>.*?</a>#is',
			fn( array $link ): string => $this->leads_out_of_reach( $link[0] )
				? esc_html__( '[a document that isn’t shared with AI tools]', 'cortext' )
				: $this->without_names_above( $link[0] ),
			$content
		);
	}

	/**
	 * An address names the documents above too, and with chosen documents those
	 * can be out of reach.
	 *
	 * @param string $link Link to a document within reach, or to anything else.
	 */
	private function without_names_above( string $link ): string {
		return preg_replace_callback(
			self::ADDRESS,
			fn( array $address ): string => $address[1] . implode(
				'/',
				array_filter(
					self::names( $address[2] ),
					fn( string $name ): bool => ! isset( $this->slugs[ self::plain( $name ) ] )
				)
			),
			$link
		);
	}

	/**
	 * The names in a document's address, from the outermost in.
	 *
	 * @param string $path Path in the address.
	 * @return string[]
	 */
	private static function names( string $path ): array {
		return explode( '/', trim( str_ireplace( '%2F', '/', $path ), '/' ) );
	}

	private static function plain( string $name ): string {
		return strtolower( rawurldecode( $name ) );
	}

	private function leads_out_of_reach( string $link ): bool {
		$tag = substr( $link, 0, (int) strpos( $link, '>' ) );
		if (
			preg_match( '/\b(?:data-(?:crtxt-mention|id)=["\']|href=["\'][^"\']*[?&;](?:p|page_id)=)(\d+)/i', $tag, $id )
			&& isset( $this->out_of_reach[ (int) $id[1] ] )
		) {
			return true;
		}
		if ( ! preg_match( self::ADDRESS, $tag, $address ) ) {
			return false;
		}
		$names = self::names( $address[2] );
		return isset( $this->slugs[ self::plain( end( $names ) ) ] );
	}

	/**
	 * Documents hidden from every tool, without the ones inside.
	 *
	 * @return int[]
	 */
	public static function hidden(): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- One read by key, outside any post query.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s", self::HIDDEN_META ) ) );
	}

	/**
	 * Documents a tool can't reach.
	 *
	 * @param int[]            $hidden   Documents hidden from every tool.
	 * @param int[]|null       $roots    Documents chosen for the tool, or null for all.
	 * @param array<int,int[]> $children What each document holds.
	 * @return array<int,true>
	 */
	private static function out_of_reach( array $hidden, ?array $roots, array $children ): array {
		$out = self::with_inside( $hidden, $children );
		if ( null !== $roots ) {
			$everything = array();
			foreach ( $children as $parent => $inside ) {
				$everything += array( $parent => true ) + array_fill_keys( $inside, true );
			}
			$out += array_diff_key( $everything, self::with_inside( $roots, $children ) );
		}
		unset( $out[0] );
		return $out;
	}

	/**
	 * Puts views without the documents out of reach in front of the site's
	 * tables, only for this connection to the database, and stops it from
	 * saving anything: results worked out from part of the documents must not
	 * replace the ones the app keeps.
	 *
	 * @param int[] $out     Documents out of reach.
	 * @param int[] $unnamed The ones among them that stay without their content.
	 */
	private function replace_tables( array $out, array $unnamed ): void {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- One read by key, once per message.
		$formulas = array_map( 'intval', $wpdb->get_col( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = 'type' AND meta_value = 'formula'" ) );
		$formulas = array_filter( $formulas, array( Materializer::class, 'reads_relations' ) );
		$index    = ( new FieldValueIndex() )->table_name();
		$pdo      = $wpdb->dbh->get_connection()->get_pdo();

		// phpcs:disable WordPress.DB.RestrictedClasses.mysql__PDO, WordPress.DB.DirectDatabaseQuery -- The desktop database is SQLite, and only it has these views. Every value is an integer or a table's own name.
		$lists = array(
			'cortext_ai_out'     => array_diff( $out, $unnamed ),
			'cortext_ai_unnamed' => $unnamed,
			'cortext_ai_formula' => $formulas,
		);
		foreach ( $lists as $name => $ids ) {
			$pdo->exec( "CREATE TEMP TABLE {$name} (id INTEGER PRIMARY KEY)" );
			foreach ( array_chunk( $ids, 500 ) as $chunk ) {
				$pdo->exec( "INSERT INTO temp.{$name} VALUES (" . implode( '),(', $chunk ) . ')' );
			}
		}
		foreach ( $pdo->query( "SELECT post_name FROM main.{$wpdb->posts} WHERE ID IN (SELECT id FROM temp.cortext_ai_out UNION SELECT id FROM temp.cortext_ai_unnamed)" ) as $row ) {
			$this->slugs[ self::plain( $row['post_name'] ) ] = true;
		}
		unset( $this->slugs[''] );

		$conceal = array( $this, 'conceal' );
		if ( $pdo instanceof \Pdo\Sqlite ) {
			$pdo->createFunction( 'cortext_ai_conceal', $conceal, 1 );
		} else {
			$pdo->sqliteCreateFunction( 'cortext_ai_conceal', $conceal, 1 );
		}

		$columns = array();
		foreach ( $pdo->query( "PRAGMA main.table_info({$wpdb->posts})" ) as $column ) {
			$name      = $column['name'];
			$value     = 'post_content' === $name ? 'cortext_ai_conceal(post_content)' : $name;
			$columns[] = in_array( $name, array( 'post_title', 'post_content', 'post_excerpt', 'post_name' ), true )
				? "CASE WHEN ID IN (SELECT id FROM temp.cortext_ai_unnamed) THEN '' ELSE {$value} END AS {$name}"
				: $name;
		}
		$columns = implode( ', ', $columns );
		$out     = 'NOT IN (SELECT id FROM temp.cortext_ai_out)';
		$formula = "NOT IN (SELECT 'field-' || id FROM temp.cortext_ai_formula)";
		$icon    = "meta_key = '" . DocumentIdentity::META_KEY . "' AND post_id IN (SELECT id FROM temp.cortext_ai_unnamed)";
		$pdo->exec( "CREATE TEMP VIEW {$wpdb->posts} AS SELECT {$columns} FROM main.{$wpdb->posts} WHERE ID {$out}" );
		$pdo->exec( "CREATE TEMP VIEW {$wpdb->postmeta} AS SELECT * FROM main.{$wpdb->postmeta} WHERE post_id {$out} AND meta_key {$formula} AND NOT ({$icon})" );
		$pdo->exec( "CREATE TEMP VIEW {$wpdb->term_relationships} AS SELECT * FROM main.{$wpdb->term_relationships} WHERE object_id {$out}" );
		$pdo->exec( "CREATE TEMP VIEW {$index} AS SELECT * FROM main.{$index} WHERE row_id {$out} AND field_id NOT IN (SELECT id FROM temp.cortext_ai_formula)" );
		$pdo->exec( 'PRAGMA query_only = 1' );
		// phpcs:enable WordPress.DB.RestrictedClasses.mysql__PDO, WordPress.DB.DirectDatabaseQuery
	}

	/**
	 * What each document holds: the ones inside it, its sub-items and, for a
	 * collection, the ones in it.
	 *
	 * @return array<int,int[]>
	 */
	private static function children(): array {
		global $wpdb;
		$children = array();
		// phpcs:disable WordPress.DB.DirectDatabaseQuery -- Reads of whole columns of IDs, once per message.
		foreach ( $wpdb->get_results( $wpdb->prepare( "SELECT ID, post_parent FROM {$wpdb->posts} WHERE post_type = %s", Document::POST_TYPE ) ) as $post ) {
			$children[ (int) $post->post_parent ][] = (int) $post->ID;
		}
		foreach ( TraitTaxonomy::all_trait_ids() as $collection_id ) {
			$ids                        = $wpdb->get_col( $wpdb->prepare( "SELECT object_id FROM {$wpdb->term_relationships} WHERE term_taxonomy_id = %d", TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id ) ) );
			$children[ $collection_id ] = array_merge( $children[ $collection_id ] ?? array(), array_map( 'intval', $ids ) );
			$parent_field_id            = SubItems::parent_field_id( $collection_id );
			if ( $parent_field_id > 0 ) {
				foreach ( $wpdb->get_results( $wpdb->prepare( "SELECT post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s", Relations::meta_key( $parent_field_id ) ) ) as $sub_item ) {
					$children[ (int) $sub_item->meta_value ][] = (int) $sub_item->post_id;
				}
			}
		}
		// phpcs:enable WordPress.DB.DirectDatabaseQuery
		return $children;
	}

	/**
	 * Adds everything inside some documents to them.
	 *
	 * @param int[]            $ids      Documents.
	 * @param array<int,int[]> $children What each document holds.
	 * @return array<int,true> Those and everything inside.
	 */
	private static function with_inside( array $ids, array $children ): array {
		$found = array();
		while ( array() !== $ids ) {
			$id = array_pop( $ids );
			if ( isset( $found[ $id ] ) ) {
				continue;
			}
			$found[ $id ] = true;
			array_push( $ids, ...( $children[ $id ] ?? array() ) );
		}
		return $found;
	}
}
