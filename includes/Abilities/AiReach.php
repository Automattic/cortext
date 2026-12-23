<?php
/**
 * Which documents AI tools can reach in the desktop app.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Abilities;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\Bookmark;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\Formula\Materializer;
use Cortext\Frontend\PropertyRenderer;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\Relations;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_HTML_Tag_Processor;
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

	/** What comes before a document's path in its address, also inside a block's JSON, and the path. */
	private const ADDRESS = '/((?:[?&;]|\\\\u0026)' . Document::POST_TYPE . '=)((?:(?!\\\\u0026)[^"\'&\#<>\s])+)/i';

	/**
	 * The other addresses that open a document: the app's own, which carry its
	 * ID at the end of its name, and the ones with only its ID. What comes
	 * before the value, the parameter's name, and the value.
	 */
	private const ID_ADDRESS = '/((?:[?&;]|\\\\u0026)(p|page_id|peek|collectionRow|collection)=)((?:\\\\\/|(?!\\\\u00(?:26|22|3c|3e))\\\\u[0-9a-f]{4}|[^"\'&\#<>\s\\\\])+)/i';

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
	 * Takes what another document's content says of documents out of reach out
	 * of it: their names in mentions, links and bookmarks, and the values it
	 * shows of its own properties, saved as they were with those documents.
	 * Reading the document fills those values in again.
	 *
	 * @param string|null $content Content.
	 */
	public function conceal( ?string $content ): ?string {
		if ( null === $content ) {
			return null;
		}
		$notice  = esc_html__( '[a document that isn’t shared with AI apps]', 'cortext' );
		$content = preg_replace_callback(
			'#<!-- wp:' . Bookmark::BLOCK_NAME . ' (.*?)/?-->#s',
			fn( array $block ): string => $this->leads_out_of_reach( (string) ( json_decode( $block[1], true )['url'] ?? '' ) )
				? "<!-- wp:paragraph --><p>{$notice}</p><!-- /wp:paragraph -->"
				: $block[0],
			$this->without_links( $content, $notice )
		);
		return null === $content ? null : $this->without_names( ( new PropertyRenderer() )->without_values( $content ) );
	}

	/**
	 * Puts a notice in place of the links and mentions that open a document
	 * out of reach.
	 *
	 * @param string $content Content.
	 * @param string $notice  Notice.
	 */
	private function without_links( string $content, string $notice ): string {
		// Most documents have none, and reading every tag takes longer.
		preg_match_all( '/\bdata-(?:crtxt-mention|id)\s*=\s*["\']?(\d+)/i', $content, $ids );
		if ( array() === array_intersect_key( array_flip( $ids[1] ), $this->out_of_reach ) && ! $this->names_out_of_reach( $content ) ) {
			return $content;
		}

		$tags  = new class( $content ) extends WP_HTML_Tag_Processor {
			/**
			 * Where the current tag starts and ends.
			 *
			 * @return int[]
			 */
			public function position(): array {
				$this->set_bookmark( 'tag' );
				$tag = $this->bookmarks['tag'];
				return array( $tag->start, $tag->start + $tag->length );
			}
		};
		$shown = '';
		$from  = 0;
		// Whether what follows is the text of a link to leave out.
		$is_out = false;
		while ( $tags->next_tag(
			array(
				'tag_name'    => 'A',
				'tag_closers' => 'visit',
			)
		) ) {
			list( $start, $end ) = $tags->position();
			if ( $is_out ) {
				// A link inside another one ends it.
				$from   = $tags->is_tag_closer() ? $end : $start;
				$is_out = false;
			}
			if ( $tags->is_tag_closer() ) {
				continue;
			}
			$is_out = isset( $this->out_of_reach[ (int) $tags->get_attribute( 'data-id' ) ] )
				|| isset( $this->out_of_reach[ (int) $tags->get_attribute( 'data-crtxt-mention' ) ] )
				|| $this->leads_out_of_reach( (string) $tags->get_attribute( 'href' ) );
			if ( $is_out ) {
				$shown .= substr( $content, $from, $start - $from ) . $notice;
			}
		}
		return $is_out ? $shown : $shown . substr( $content, $from );
	}

	/**
	 * Takes the names of documents out of reach out of the addresses in a
	 * text. The address of a document within reach names the ones above too.
	 *
	 * @param string $text Text.
	 */
	private function without_names( string $text ): ?string {
		$text = preg_replace_callback(
			self::ID_ADDRESS,
			fn( array $address ): string => $this->has_id_out_of_reach( $address ) ? $address[1] : $address[0],
			$text
		);
		return null === $text ? null : preg_replace_callback(
			self::ADDRESS,
			fn( array $address ): string => $address[1] . implode(
				'/',
				array_filter(
					self::names( $address[2] ),
					fn( string $name ): bool => ! isset( $this->slugs[ self::plain( $name ) ] )
				)
			),
			$text
		);
	}

	/**
	 * Whether a property's value has the address of a document out of reach,
	 * or of one under it.
	 *
	 * @param string|null $value Value.
	 */
	public function names_out_of_reach( ?string $value ): bool {
		if ( null === $value || ! str_contains( $value, '=' ) ) {
			return false;
		}
		if ( $this->has_address_by_id( $value ) ) {
			return true;
		}
		if ( ! preg_match_all( self::ADDRESS, $value, $addresses ) ) {
			return false;
		}
		$names = array_map( array( self::class, 'plain' ), array_merge( ...array_map( array( self::class, 'names' ), $addresses[2] ) ) );
		return array() !== array_intersect_key( array_flip( $names ), $this->slugs );
	}

	/**
	 * The names in a document's address, from the outermost in.
	 *
	 * @param string $path Path in the address.
	 * @return string[]
	 */
	private static function names( string $path ): array {
		return explode( '/', trim( str_ireplace( array( '%2F', '\/' ), '/', $path ), '/' ) );
	}

	private static function plain( string $name ): string {
		return strtolower( rawurldecode( $name ) );
	}

	/**
	 * Whether an address opens a document out of reach.
	 *
	 * @param string $url Address.
	 */
	private function leads_out_of_reach( string $url ): bool {
		if ( $this->has_address_by_id( $url ) ) {
			return true;
		}
		if ( ! preg_match( self::ADDRESS, $url, $address ) ) {
			return false;
		}
		$names = self::names( $address[2] );
		return isset( $this->slugs[ self::plain( end( $names ) ) ] );
	}

	/**
	 * Whether a text has the address of a document out of reach with its ID.
	 *
	 * @param string $text Text.
	 */
	private function has_address_by_id( string $text ): bool {
		preg_match_all( self::ID_ADDRESS, $text, $addresses, PREG_SET_ORDER );
		foreach ( $addresses as $address ) {
			if ( $this->has_id_out_of_reach( $address ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Whether a parameter of an address has the ID of a document out of reach:
	 * "364", "/plan-364" or "side:plan-364".
	 *
	 * @param string[] $address What ID_ADDRESS found.
	 */
	private function has_id_out_of_reach( array $address ): bool {
		$value = rawurldecode( str_ireplace( array( '\/', '\u002d' ), array( '/', '-' ), $address[3] ) );
		preg_match_all( '/(?:^|[^a-z0-9])(\d+)(?![\w-])/i', $value, $ids );
		$out = array_intersect_key( array_flip( $ids[1] ), $this->out_of_reach );
		// Documents within reach give the ID of their collection too.
		return array() !== ( 'collection' === strtolower( $address[2] ) ? array_diff_key( $out, $this->unnamed ) : $out );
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
	 * The hidden document that takes another one along with it, if any.
	 *
	 * @param int $id Document.
	 */
	public static function hidden_with( int $id ): ?int {
		$hidden   = array_diff( self::hidden(), array( $id ) );
		$children = array() === $hidden ? array() : self::children();
		foreach ( $hidden as $root ) {
			if ( isset( self::with_inside( array( $root ), $children )[ $id ] ) ) {
				return $root;
			}
		}
		return null;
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
			// Properties that stay without a name.
			'cortext_ai_field'   => array(),
		);
		foreach ( $lists as $name => $ids ) {
			$pdo->exec( "CREATE TEMP TABLE {$name} (id INTEGER PRIMARY KEY)" );
			foreach ( array_chunk( $ids, 500 ) as $chunk ) {
				$pdo->exec( "INSERT INTO temp.{$name} VALUES (" . implode( '),(', $chunk ) . ')' );
			}
		}
		// A relation is called after the collection it links to unless the person
		// names it, and a rollup after the one it reads.
		$nowhere = 'IN (SELECT id FROM temp.cortext_ai_out UNION SELECT id FROM temp.cortext_ai_unnamed)';
		$pdo->exec(
			"INSERT INTO temp.cortext_ai_field
			WITH RECURSIVE field(id) AS (
				SELECT post_id FROM main.{$wpdb->postmeta} WHERE meta_key = 'related_collection_id' AND CAST(meta_value AS INTEGER) {$nowhere}
				UNION
				SELECT post_id FROM main.{$wpdb->postmeta} JOIN field ON CAST(meta_value AS INTEGER) = field.id WHERE meta_key IN ('rollup_relation_field_id', 'rollup_target_field_id')
			)
			SELECT id FROM field"
		);
		foreach ( $pdo->query( "SELECT post_name FROM main.{$wpdb->posts} WHERE ID {$nowhere}" ) as $row ) {
			$this->slugs[ self::plain( $row['post_name'] ) ] = true;
		}
		unset( $this->slugs[''] );

		$create = array( $pdo, $pdo instanceof \Pdo\Sqlite ? 'createFunction' : 'sqliteCreateFunction' );
		$create( 'cortext_ai_conceal', array( $this, 'conceal' ), 1 );
		$create( 'cortext_ai_names', fn( ?string $value ): int => (int) $this->names_out_of_reach( $value ), 1 );

		$columns = array();
		foreach ( $pdo->query( "PRAGMA main.table_info({$wpdb->posts})" ) as $column ) {
			$name      = $column['name'];
			$value     = 'post_content' === $name ? 'cortext_ai_conceal(post_content)' : $name;
			$columns[] = in_array( $name, array( 'post_title', 'post_content', 'post_excerpt', 'post_name' ), true )
				? "CASE WHEN ID IN (SELECT id FROM temp.cortext_ai_unnamed UNION SELECT id FROM temp.cortext_ai_field) THEN '' ELSE {$value} END AS {$name}"
				: $name;
		}
		$columns = implode( ', ', $columns );
		$out     = 'NOT IN (SELECT id FROM temp.cortext_ai_out)';
		$formula = "NOT IN (SELECT 'field-' || id FROM temp.cortext_ai_formula)";
		$icon    = "meta_key = '" . DocumentIdentity::META_KEY . "' AND post_id IN (SELECT id FROM temp.cortext_ai_unnamed)";
		$named   = static fn( string $column ): string => "({$column} LIKE '%=%' AND cortext_ai_names({$column}))";
		$pdo->exec( "CREATE TEMP VIEW {$wpdb->posts} AS SELECT {$columns} FROM main.{$wpdb->posts} WHERE ID {$out}" );
		$pdo->exec( "CREATE TEMP VIEW {$wpdb->postmeta} AS SELECT * FROM main.{$wpdb->postmeta} WHERE post_id {$out} AND meta_key {$formula} AND NOT ({$icon}) AND NOT coalesce({$named( 'meta_value' )}, 0)" );
		$pdo->exec( "CREATE TEMP VIEW {$wpdb->term_relationships} AS SELECT * FROM main.{$wpdb->term_relationships} WHERE object_id {$out}" );
		$pdo->exec( "CREATE TEMP VIEW {$index} AS SELECT * FROM main.{$index} WHERE row_id {$out} AND field_id NOT IN (SELECT id FROM temp.cortext_ai_formula) AND NOT coalesce({$named( 'value_text' )}, 0)" );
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
