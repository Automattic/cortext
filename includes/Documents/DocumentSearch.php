<?php
/**
 * Searches documents by the text people read, with filters.
 *
 * Prototype: reads every document the user can open on each search, which is
 * fine for hundreds of them. A saved copy of the text would replace
 * `readable_text()` and the loop in `search()`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Documents;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\Frontend\PropertyRenderer;
use Cortext\Mention\Mention;
use Cortext\PostType\Document;
use Cortext\Rest\RowsFilterQuery;
use WP_Post;
use WP_Query;

final class DocumentSearch {

	public const EDITED_PERIODS = array( 'today', 'week', 'month', 'year' );

	private const SNIPPET_BEFORE = 28;
	private const SNIPPET_LENGTH = 160;

	private Documents $documents;

	private RowsFilterQuery $rows;

	public function __construct( ?Documents $documents = null ) {
		$this->rows      = new RowsFilterQuery();
		$this->documents = $documents ?? new Documents( $this->rows );
	}

	/**
	 * Documents the current user can open that have every word searched for
	 * and pass every filter. Without a search, the last edited go first.
	 *
	 * @param array{search?: string, titles_only?: bool, within?: int, author?: int, edited?: string, per_page?: int} $args Search and filters.
	 * @return array{documents: array<int,array<string,mixed>>, total: int}
	 */
	public function search( array $args ): array {
		$search      = trim( (string) ( $args['search'] ?? '' ) );
		$words       = self::words( $search );
		$titles_only = ! empty( $args['titles_only'] );
		$within      = (int) ( $args['within'] ?? 0 );
		$author      = (int) ( $args['author'] ?? 0 );
		$since       = self::edited_since( (string) ( $args['edited'] ?? '' ) );
		$created     = self::edited_since( (string) ( $args['created'] ?? '' ) );
		$posts       = $this->openable_posts( ! empty( $args['archived'] ) );
		$inside      = $within > 0 ? $this->ids_within( $within, $posts ) : null;

		$found = array();
		foreach ( $posts as $post ) {
			if (
				( null !== $inside && ! isset( $inside[ $post->ID ] ) )
				|| ( $author > 0 && $author !== (int) $post->post_author )
				|| ( null !== $since && $post->post_modified_gmt < $since )
				|| ( null !== $created && get_gmt_from_date( $post->post_date ) < $created )
				|| ( ! empty( $args['public'] ) && ( 'publish' !== $post->post_status || '' !== $post->post_password ) )
			) {
				continue;
			}
			$title = self::fold( $this->title( $post ) );
			$rank  = self::title_rank( $title, self::fold( $search ), $words );
			if ( null === $rank ) {
				if ( $titles_only ) {
					continue;
				}
				$text = $title . "\n" . self::fold( implode( "\n", $this->texts( $post ) ) );
				if ( ! self::has_every_word( $text, $words ) ) {
					continue;
				}
				$rank = 4;
			}
			$found[] = array( $rank, $post );
		}

		usort(
			$found,
			static fn( array $a, array $b ): int => array( $a[0], $b[1]->post_modified_gmt, $b[1]->ID ) <=> array( $b[0], $a[1]->post_modified_gmt, $a[1]->ID )
		);

		$results = array();
		foreach ( array_slice( $found, 0, (int) ( $args['per_page'] ?? 10 ) ) as list( , $post ) ) {
			$result = $this->documents->format_document(
				$post,
				array(
					'include_tables'       => true,
					'include_parent_title' => true,
					'include_trait_flags'  => true,
				)
			);
			if ( null === $result ) {
				continue;
			}
			$result['author']  = self::person( (int) $post->post_author );
			$result['edited']  = mysql_to_rfc3339( $post->post_modified_gmt ) . 'Z';
			$result['snippet'] = $titles_only ? null : $this->snippet( $post, $words );
			$title             = $this->title( $post );

			$result['title_pieces'] = self::pieces( mb_str_split( $title ), self::matching_letters( $title, $words ), 0, mb_strlen( $title ) );
			$results[]              = $result;
		}

		return array(
			'documents' => $results,
			'total'     => count( $found ),
		);
	}

	/**
	 * What the filters can be set to: the people who created documents the
	 * user can open, and the pages and collections that have some inside.
	 *
	 * @return array{people: array<int,array<string,mixed>>, places: array<int,array<string,mixed>>}
	 */
	public function filter_values(): array {
		$people = array();
		$places = array();
		foreach ( $this->openable_posts() as $post ) {
			$author            = (int) $post->post_author;
			$people[ $author ] = ( $people[ $author ] ?? 0 ) + 1;
			foreach ( $this->containers( $post ) as $id ) {
				$places[ $id ] = ( $places[ $id ] ?? 0 ) + 1;
			}
		}
		arsort( $people );
		arsort( $places );

		$place_values = array();
		foreach ( array_keys( $places ) as $id ) {
			$place = get_post( $id );
			if ( ! $this->can_be_named( $place ) ) {
				continue;
			}
			$place_values[] = $this->documents->format_document(
				$place,
				array(
					'include_parent_title' => true,
					'include_trait_flags'  => true,
				)
			);
		}

		return array(
			'people' => array_values( array_filter( array_map( array( self::class, 'person' ), array_keys( $people ) ) ) ),
			'places' => array_values( array_filter( $place_values ) ),
		);
	}

	/**
	 * Every live document the current user can open, as `Documents::list()`
	 * decides it.
	 *
	 * @param bool $with_archived Whether to add the archived ones.
	 * @return WP_Post[]
	 */
	private function openable_posts( bool $with_archived = false ): array {
		$args = array(
			'post_type'           => Document::POST_TYPE,
			'post_status'         => $with_archived ? array( ...Documents::DEFAULT_STATUSES, Documents::STATUS_ARCHIVED ) : Documents::DEFAULT_STATUSES,
			'posts_per_page'      => -1,
			'ignore_sticky_posts' => true,
			'no_found_rows'       => true,
		);
		if ( ! current_user_can( get_post_type_object( Document::POST_TYPE )->cap->edit_others_posts ) ) {
			$args['author'] = get_current_user_id();
		}
		return array_values(
			array_filter(
				( new WP_Query( $args ) )->posts,
				static fn( WP_Post $post ): bool => current_user_can( 'edit_post', $post->ID )
			)
		);
	}

	/**
	 * Whether the user may see a page or collection's name.
	 *
	 * @param mixed $place Post, if it exists.
	 */
	private function can_be_named( $place ): bool {
		return $place instanceof WP_Post
			&& Document::POST_TYPE === $place->post_type
			&& Documents::is_live_status( $place->post_status )
			&& current_user_can( 'read_post', $place->ID );
	}

	/**
	 * The page and the collections a document is directly in.
	 *
	 * @param WP_Post $post Document.
	 * @return int[]
	 */
	private function containers( WP_Post $post ): array {
		return array_filter( array( (int) $post->post_parent, ...$this->documents->membership_ids( $post->ID ) ) );
	}

	/**
	 * Ids inside a page or collection, at any depth. It only goes down
	 * through documents the user can open, so it never tells that one is
	 * inside another they can't.
	 *
	 * @param int       $place_id Page or collection.
	 * @param WP_Post[] $posts    Documents the user can open.
	 * @return array<int,true>
	 */
	private function ids_within( int $place_id, array $posts ): array {
		if ( ! $this->can_be_named( get_post( $place_id ) ) ) {
			return array();
		}
		$children = array();
		foreach ( $posts as $post ) {
			foreach ( $this->containers( $post ) as $container ) {
				$children[ $container ][] = $post->ID;
			}
		}
		$inside = array();
		$queue  = array( $place_id );
		while ( array() !== $queue ) {
			foreach ( $children[ array_shift( $queue ) ] ?? array() as $child ) {
				if ( ! isset( $inside[ $child ] ) && $child !== $place_id ) {
					$inside[ $child ] = true;
					$queue[]          = $child;
				}
			}
		}
		return $inside;
	}

	/**
	 * Start of an "edited" period in the site's time zone, as GMT.
	 *
	 * @param string $period One of `EDITED_PERIODS`.
	 */
	private static function edited_since( string $period ): ?string {
		$days = array(
			'today' => 0,
			'week'  => 6,
			'month' => 29,
			'year'  => 364,
		)[ $period ] ?? null;
		if ( null === $days ) {
			return null;
		}
		return current_datetime()
			->setTime( 0, 0 )
			->modify( "-{$days} days" )
			->setTimezone( new \DateTimeZone( 'UTC' ) )
			->format( 'Y-m-d H:i:s' );
	}

	/**
	 * Someone's public details, or null when the account is gone.
	 *
	 * @param int $id User id.
	 * @return ?array{id: int, name: string, is_you: bool}
	 */
	private static function person( int $id ): ?array {
		$user = get_userdata( $id );
		return $user ? array(
			'id'     => $id,
			'name'   => $user->display_name,
			'is_you' => get_current_user_id() === $id,
		) : null;
	}

	private function title( WP_Post $post ): string {
		return html_entity_decode( $this->documents->post_title( $post ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );
	}

	/**
	 * The texts of a document besides its title: its excerpt, its content and
	 * its text properties, from collections the user can read.
	 *
	 * @param WP_Post $post Document.
	 * @return string[]
	 */
	private function texts( WP_Post $post ): array {
		$texts = array(
			self::readable_text( $post->post_content ),
			self::readable_text( $post->post_excerpt ),
		);
		foreach ( $this->documents->find_live_traits_for_document( $post ) as $collection ) {
			if ( ! current_user_can( 'read_post', $collection->ID ) ) {
				continue;
			}
			foreach ( $this->rows->field_schema_for( $collection->ID ) as $field ) {
				if ( empty( $field['system'] ) && FieldTypeRegistry::is_text_like( (string) $field['type'] ) ) {
					foreach ( get_post_meta( $post->ID, (string) $field['key'], false ) as $value ) {
						if ( is_scalar( $value ) && '' !== trim( (string) $value ) ) {
							$texts[] = get_post_field( 'post_title', $field['id'], 'raw' ) . ': ' . self::readable_text( (string) $value );
						}
					}
				}
			}
		}
		return array_values( array_unique( array_filter( $texts ) ) );
	}

	/**
	 * The text people read in saved block markup: no block comments, tags or
	 * attributes. A document mention shows its document's current title, and
	 * nothing when the user can't read it. Properties shown in the text are
	 * left out, since they repeat values that may name other documents.
	 *
	 * @param string $content Saved content.
	 */
	public static function readable_text( string $content ): string {
		if ( '' === trim( $content ) ) {
			return '';
		}
		// A bookmark keeps the text it shows in its attributes.
		$content = (string) preg_replace_callback(
			'#<!--\s+wp:cortext/bookmark\s+(\{.*?\})\s+/?-->#s',
			static function ( array $matches ): string {
				$bookmark = json_decode( $matches[1], true );
				return '<p>' . esc_html( ( $bookmark['title'] ?? '' ) . ' ' . ( $bookmark['description'] ?? '' ) ) . '</p>';
			},
			$content
		);
		$content = (string) preg_replace( '#<!--.*?-->|<(script|style)\b.*?</\1>#is', '', $content );
		$content = (string) preg_replace_callback(
			'#<a\b(?=[^>]*\b' . Mention::ATTRIBUTE . '=(["\'])(\d+)\1)[^>]*>.*?</a>#is',
			static function ( array $matches ): string {
				$post = get_post( (int) $matches[2] );
				return $post instanceof WP_Post
					&& Document::POST_TYPE === $post->post_type
					&& Documents::is_live_status( $post->post_status )
					&& current_user_can( 'read_post', $post->ID )
					? esc_html( $post->post_title )
					: '';
			},
			$content
		);
		$content = (string) preg_replace(
			'#<span\b(?=[^>]*\b' . PropertyRenderer::ATTRIBUTE . '=)[^>]*>(?<inner>(?:[^<]++|<(?!/?span\b)|<span\b[^>]*>(?&inner)</span>)*)</span>#is',
			'',
			$content
		);
		// Inline tags can split a word; every other one ends it.
		$content = (string) preg_replace( '#</?(?!(?:a|abbr|b|bdo|code|em|i|kbd|mark|s|span|strong|sub|sup|u)\b)[a-z][^>]*>#i', ' ', $content );
		$content = html_entity_decode( wp_strip_all_tags( $content ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );
		return trim( (string) preg_replace( '/\s+/u', ' ', $content ) );
	}

	/**
	 * The words searched for, without case or accents.
	 *
	 * @param string $search Search.
	 * @return string[]
	 */
	private static function words( string $search ): array {
		return array_values( array_unique( preg_split( '/\s+/', self::fold( $search ), -1, PREG_SPLIT_NO_EMPTY ) ) );
	}

	private static function fold( string $text ): string {
		return mb_strtolower( remove_accents( $text ) );
	}

	/**
	 * How well a title matches, best first, or null when a word is missing.
	 *
	 * @param string   $title  Folded title.
	 * @param string   $search Folded search.
	 * @param string[] $words  Folded words.
	 */
	private static function title_rank( string $title, string $search, array $words ): ?int {
		if ( ! self::has_every_word( $title, $words ) ) {
			return null;
		}
		if ( array() === $words || str_starts_with( $title, $search ) ) {
			return 1;
		}
		return str_contains( $title, $search ) ? 2 : 3;
	}

	private static function has_every_word( string $text, array $words ): bool {
		foreach ( $words as $word ) {
			if ( ! str_contains( $text, $word ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * The part of a document's text where the search shows up, cut in pieces
	 * that say which ones match. Null when only the title matches.
	 *
	 * @param WP_Post  $post  Document.
	 * @param string[] $words Folded words.
	 * @return ?array<int,array{text: string, match: bool}>
	 */
	private function snippet( WP_Post $post, array $words ): ?array {
		$best       = null;
		$best_count = 0;
		foreach ( $this->texts( $post ) as $text ) {
			$folded = self::fold( $text );
			$count  = count( array_filter( $words, static fn( string $word ): bool => str_contains( $folded, $word ) ) );
			if ( $count > $best_count ) {
				$best       = $text;
				$best_count = $count;
			}
		}
		if ( null === $best ) {
			return null;
		}

		$letters = mb_str_split( $best );
		$matches = self::matching_letters( $best, $words );
		if ( array() === $matches ) {
			return null;
		}
		$start = max( 0, min( array_keys( $matches ) ) - self::SNIPPET_BEFORE );
		while ( $start > 0 && ! isset( $matches[ $start ] ) && ' ' !== $letters[ $start - 1 ] ) {
			++$start;
		}
		$end      = min( count( $letters ), $start + self::SNIPPET_LENGTH );
		$ellipsis = array(
			array(
				'text'  => '…',
				'match' => false,
			),
		);
		return array(
			...( $start > 0 ? $ellipsis : array() ),
			...self::pieces( $letters, $matches, $start, $end ),
			...( $end < count( $letters ) ? $ellipsis : array() ),
		);
	}

	/**
	 * Positions of the letters that match a word. Folding can change a text's
	 * length ("ß" is "ss"), so it folds each letter and remembers where it
	 * came from.
	 *
	 * @param string   $text  Text.
	 * @param string[] $words Folded words.
	 * @return array<int,true>
	 */
	private static function matching_letters( string $text, array $words ): array {
		$folded = '';
		$origin = array();
		foreach ( mb_str_split( $text ) as $index => $letter ) {
			$piece   = self::fold( $letter );
			$folded .= $piece;
			for ( $byte = strlen( $piece ); $byte > 0; $byte-- ) {
				$origin[] = $index;
			}
		}
		$matches = array();
		foreach ( $words as $word ) {
			$at = strpos( $folded, $word );
			while ( false !== $at ) {
				foreach ( range( $origin[ $at ], $origin[ $at + strlen( $word ) - 1 ] ) as $index ) {
					$matches[ $index ] = true;
				}
				$at = strpos( $folded, $word, $at + strlen( $word ) );
			}
		}
		return $matches;
	}

	/**
	 * Cuts a text where matches start and end.
	 *
	 * @param string[]        $letters Text, by letter.
	 * @param array<int,true> $matches Positions that match.
	 * @param int             $start   First letter to keep.
	 * @param int             $end     Letter to stop before.
	 * @return array<int,array{text: string, match: bool}>
	 */
	private static function pieces( array $letters, array $matches, int $start, int $end ): array {
		$pieces = array();
		for ( $index = $start; $index < $end; $index++ ) {
			$is_match = isset( $matches[ $index ] );
			$last     = count( $pieces ) - 1;
			if ( $last >= 0 && $pieces[ $last ]['match'] === $is_match ) {
				$pieces[ $last ]['text'] .= $letters[ $index ];
			} else {
				$pieces[] = array(
					'text'  => $letters[ $index ],
					'match' => $is_match,
				);
			}
		}
		return $pieces;
	}
}
