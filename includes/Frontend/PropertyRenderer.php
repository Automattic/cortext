<?php
/**
 * Resolves property references in a row's text during public rendering, and
 * writes a row's values into the references it's created with from a template.
 *
 * The editor saves each reference with a snapshot of the value, so the
 * public page reads the current value again: the property may have changed
 * outside the editor, and a rollup changes with other rows.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\PropertyText;
use Cortext\PostType\Document;
use WP_Query;

final class PropertyRenderer {

	public const ATTRIBUTE = 'data-crtxt-property';

	public const EMPTY_ATTRIBUTE = 'data-crtxt-empty';

	public function __construct( private PropertyText $property_text = new PropertyText() ) {}

	public function register(): void {
		add_filter( 'the_content', array( $this, 'refresh_properties' ), 12 );
		add_filter( 'post_search_columns', array( $this, 'search_shown_text' ), 10, 3 );
		add_filter( 'posts_search_orderby', array( $this, 'order_by_shown_text' ), 10, 2 );
	}

	/**
	 * Saved text holds property values and mention titles as the person who
	 * wrote it saw them, and each reader may see others. So searching documents
	 * someone can't edit reads titles and excerpts, not the saved text.
	 *
	 * @param string[] $columns Columns to search.
	 * @param string   $search  Text being searched.
	 * @param WP_Query $query   Current query.
	 * @return string[]
	 */
	public function search_shown_text( array $columns, string $search, WP_Query $query ): array {
		if ( ! self::searches_others_documents( $query ) ) {
			return $columns;
		}
		$columns = array_values( array_diff( $columns, array( 'post_content' ) ) );
		// WordPress searches every column when the list is empty.
		return count( $columns ) > 0 ? $columns : array( 'post_title' );
	}

	/**
	 * Core's order for a search of several words compares the saved text too,
	 * so those searches keep the query's own order.
	 *
	 * @param string   $orderby Search order.
	 * @param WP_Query $query   Current query.
	 */
	public function order_by_shown_text( string $orderby, WP_Query $query ): string {
		return self::searches_others_documents( $query ) ? '' : $orderby;
	}

	/**
	 * Whether a query reads documents the current user may not be able to edit.
	 *
	 * @param WP_Query $query Query with a search.
	 */
	private static function searches_others_documents( WP_Query $query ): bool {
		// A search inside one document names it by ID, without its type.
		$post_id = (int) $query->get( 'p' );
		$types   = $post_id > 0 ? array( get_post_type( $post_id ) ) : (array) $query->get( 'post_type' );
		if ( ! in_array( Document::POST_TYPE, $types, true ) ) {
			return false;
		}
		if ( current_user_can( get_post_type_object( Document::POST_TYPE )->cap->edit_others_posts ) ) {
			return false;
		}

		// WordPress copies `author` into `author__in` while it builds the query.
		$user_id = get_current_user_id();
		$authors = array_unique( array_map( 'intval', array_filter( array( $query->get( 'author' ), ...(array) $query->get( 'author__in' ) ) ) ) );
		return $user_id < 1 || array( $user_id ) !== array_values( $authors );
	}

	public function refresh_properties( string $content ): string {
		// Outside a row, such as text pasted into a page, every reference
		// resolves empty rather than publishing its saved value.
		$row_id = (int) get_the_ID();

		return $this->replace_references(
			$content,
			fn( string $key ): string => sprintf(
				'<span class="cortext-property" %1$s="%2$s">%3$s</span>',
				self::ATTRIBUTE,
				esc_attr( $key ),
				$this->property_text->markup_for_row( $row_id, $key )
			)
		);
	}

	/**
	 * Writes a row's current values into the references in its saved content,
	 * the way the editor saves them. A row made from a template starts with
	 * the template's placeholders, and is right before anyone opens it. A
	 * reference to a property the row doesn't have keeps its saved text.
	 *
	 * @param string $content Saved post content.
	 * @param int    $row_id  Row post ID.
	 */
	public function with_row_snapshots( string $content, int $row_id ): string {
		return $this->replace_references(
			$content,
			function ( string $key, string $reference ) use ( $row_id ): string {
				$snapshot = $this->property_text->snapshot_for_row( $row_id, $key );
				if ( null === $snapshot ) {
					return $reference;
				}
				return sprintf(
					'<span class="cortext-property" %1$s="%2$s"%3$s>%4$s</span>',
					self::ATTRIBUTE,
					esc_attr( $key ),
					$snapshot['empty'] ? ' ' . self::EMPTY_ATTRIBUTE . '="true"' : '',
					$snapshot['html']
				);
			}
		);
	}

	/**
	 * Writes each reference's current property name, as a template's editor
	 * shows its blanks. A reference to a property that's gone keeps its
	 * saved text.
	 *
	 * @param string $content Saved template content.
	 */
	public function with_names( string $content ): string {
		return $this->replace_references(
			$content,
			static function ( string $key, string $reference ): string {
				$name = PropertyText::name_for( $key );
				if ( '' === $name ) {
					return $reference;
				}
				return sprintf(
					'<span class="cortext-property" %1$s="%2$s" %3$s="true">%4$s</span>',
					self::ATTRIBUTE,
					esc_attr( $key ),
					self::EMPTY_ATTRIBUTE,
					esc_html( $name )
				);
			}
		);
	}

	/**
	 * Empties the references in saved content, for readers who can't see what
	 * the person who saved it saw.
	 *
	 * @param string $content Saved post content.
	 */
	public function without_values( string $content ): string {
		return $this->replace_references(
			$content,
			static fn( string $key ): string => sprintf( '<span class="cortext-property" %1$s="%2$s"></span>', self::ATTRIBUTE, esc_attr( $key ) )
		);
	}

	/**
	 * Replaces each property reference in `$content` with what `$replace`
	 * returns for its key and its full markup.
	 *
	 * @param string   $content Content with references.
	 * @param callable $replace Gets the key and the reference's markup.
	 */
	private function replace_references( string $content, callable $replace ): string {
		if ( ! str_contains( $content, self::ATTRIBUTE ) ) {
			return $content;
		}

		// The saved value can hold spans of its own (chips, the check), so
		// match up to the closing tag that pairs with the reference, skipping
		// nested spans. Property markup does not put `>` inside attribute
		// values, so the regex can stay narrow, like the mention renderer's.
		// A reference whose inner spans don't pair up (only hand-edited HTML,
		// the editor always balances them) doesn't match and keeps its saved
		// value.
		$pattern = '#<span\b(?=[^>]*\b' . self::ATTRIBUTE . '=(["\'])(?P<key>[\w-]+)\1)[^>]*>(?P<inner>(?:[^<]++|<(?!/?span\b)|<span\b[^>]*>(?P>inner)</span>)*)</span>#is';
		$next    = preg_replace_callback(
			$pattern,
			fn( array $matches ): string => $replace( $matches['key'], $matches[0] ),
			$content
		);

		return is_string( $next ) ? $next : $content;
	}
}
