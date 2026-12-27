<?php
/**
 * Shows why a search found a document: its title and the parts of its text
 * where the words are, cut in pieces that say which ones match.
 *
 * It reads each document's saved content, so use it only for the documents on
 * a page of results. The copy search reads (`SearchText`) keeps the names in
 * mentions as they were saved; here a mention shows its current name, and only
 * when the user can open what it names.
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
use Cortext\Mention\People;
use Cortext\PostType\Document;
use Cortext\Rest\RowsFilterQuery;
use WP_Post;
use WP_User;

final class SearchMatches {

	/** A second line shows up when one place doesn't have every word. */
	private const MAX_LINES = 2;

	private const LETTERS_BEFORE = 28;
	private const LINE_LENGTH    = 160;

	/** Letters looked at together while finding the first match. */
	private const WINDOW = 1000;

	/**
	 * Words searched for, without case or accents.
	 *
	 * @var string[]
	 */
	private array $words;

	public function __construct( private Documents $documents, private RowsFilterQuery $rows, string $search ) {
		$words       = (array) preg_split( '/[\s"“”]+/u', self::fold( $search ), -1, PREG_SPLIT_NO_EMPTY );
		$this->words = array_values( array_unique( $words ) );
	}

	/**
	 * The document's title in pieces, and up to two lines of its text.
	 *
	 * @param WP_Post $post        Document.
	 * @param bool    $titles_only Whether only the title was searched.
	 * @return array{title: array<int,array{text:string,match:bool}>, lines: array<int,array{label:?string,pieces:array<int,array{text:string,match:bool}>}>}
	 */
	public function find( WP_Post $post, bool $titles_only ): array {
		$title = $this->documents->post_title( $post );
		return array(
			'title' => $this->pieces( $title, 0, mb_strlen( $title ) ),
			'lines' => $titles_only || array() === $this->words ? array() : $this->lines( $post, self::fold( $title ) ),
		);
	}

	/**
	 * The parts of the text that explain a result, best first.
	 *
	 * @param WP_Post $post  Document.
	 * @param string  $title Folded title.
	 * @return array<int,array{label:?string,pieces:array<int,array{text:string,match:bool}>}>
	 */
	private function lines( WP_Post $post, string $title ): array {
		$missing  = self::without( $this->words, $title );
		$is_title = array() === $missing;
		$texts    = $this->texts( $post, ! $is_title );
		if ( $is_title ) {
			$missing = $this->words;
		}

		$lines = array();
		for ( $line = 0; $line < self::MAX_LINES && array() !== $missing; $line++ ) {
			$best      = null;
			$best_left = $missing;
			foreach ( $texts as $index => $text ) {
				$left = self::without( $missing, $text['folded'] );
				if ( count( $left ) < count( $best_left ) ) {
					$best      = $index;
					$best_left = $left;
				}
			}
			if ( null === $best ) {
				break;
			}
			$lines[] = array(
				'label'  => $texts[ $best ]['label'],
				'pieces' => $this->excerpt( $texts[ $best ]['text'] ),
			);
			$missing = $best_left;
			if ( $is_title ) {
				break;
			}
		}

		if ( array() === $lines && ! $is_title && '' !== $texts[0]['text'] ) {
			// Something the user can't open matched, or a name that changed.
			// Saying so would tell what it is, so show how the document starts.
			$lines[] = array(
				'label'  => null,
				'pieces' => $this->pieces( $texts[0]['text'], 0, self::LINE_LENGTH ),
			);
		}
		return $lines;
	}

	/**
	 * What a search looks at besides the title: the content, the excerpt, the
	 * text properties of collections the user can read and, when nothing else
	 * explains a result, link addresses and image descriptions.
	 *
	 * @param WP_Post $post        Document.
	 * @param bool    $with_hidden Whether to add what isn't seen in the text.
	 * @return array<int,array{label:?string,text:string,folded:string}> The content goes first.
	 */
	private function texts( WP_Post $post, bool $with_hidden ): array {
		$texts = array(
			array( null, self::readable_text( $post->post_content ) ),
			array( null, self::readable_text( $post->post_excerpt ) ),
		);
		foreach ( $this->documents->find_visible_traits_for_document( $post ) as $collection ) {
			if ( ! current_user_can( 'read_post', $collection->ID ) ) {
				continue;
			}
			foreach ( $this->rows->field_schema_for( $collection->ID ) as $field ) {
				if ( empty( $field['system'] ) && FieldTypeRegistry::is_text_like( (string) $field['type'] ) ) {
					foreach ( get_post_meta( $post->ID, (string) $field['key'], false ) as $value ) {
						$texts[] = array( (string) get_post_field( 'post_title', $field['id'], 'raw' ), is_scalar( $value ) ? self::readable_text( (string) $value ) : '' );
					}
				}
			}
		}
		if ( $with_hidden ) {
			foreach ( SearchText::link_addresses( $post->post_content, true ) as $address ) {
				$short   = (string) preg_replace( '#^https?://(?:www\.)?|/$#i', '', $address );
				$texts[] = array( __( 'Link', 'cortext' ), count( self::without( $this->words, self::fold( $short ) ) ) > count( self::without( $this->words, self::fold( $address ) ) ) ? $address : $short );
			}
			foreach ( SearchText::alternative_texts( $post->post_content ) as $text ) {
				$texts[] = array( __( 'Image', 'cortext' ), $text );
			}
		}
		return array_map(
			static fn( array $text ): array => array(
				'label'  => $text[0],
				'text'   => $text[1],
				'folded' => self::fold( $text[1] ),
			),
			$texts
		);
	}

	/**
	 * The text people read in block markup. A mention shows the current name of
	 * its document or person, and nothing when the user can't open it.
	 * Properties shown in the text are left out, since they repeat values that
	 * may name other documents.
	 *
	 * @param string $content Block markup.
	 */
	public static function readable_text( string $content ): string {
		if ( preg_match_all( Mention::ID_PATTERN, $content, $mentions ) ) {
			_prime_post_caches( array_unique( array_map( 'intval', $mentions[2] ) ), false );
		}
		$content = (string) preg_replace_callback(
			'#<a\b(?=[^>]*\b' . Mention::ATTRIBUTE . '=(["\'])(?P<id>\d+)\1)[^>]*>.*?</a>#is',
			static function ( array $matches ): string {
				$post = get_post( (int) $matches['id'] );
				return (int) $matches['id'] > 0
					&& $post instanceof WP_Post
					&& Document::POST_TYPE === $post->post_type
					&& Documents::is_live_status( $post->post_status )
					&& current_user_can( 'read_post', $post->ID )
					? esc_html( $post->post_title )
					: '';
			},
			$content
		);
		$content = self::replace_spans(
			$content,
			Mention::PERSON_ATTRIBUTE,
			static function ( int $id ): string {
				$user = get_userdata( $id );
				return $user instanceof WP_User && user_can( $user, People::MEMBER_CAPABILITY ) ? esc_html( $user->display_name ) : '';
			}
		);
		$content = self::replace_spans( $content, PropertyRenderer::ATTRIBUTE, static fn(): string => '' );
		return (string) SearchText::visible_text( $content );
	}

	/**
	 * Replaces the spans with an attribute, along with any inside them. Gives
	 * back nothing when the markup can't be read, rather than names that were
	 * meant to go.
	 *
	 * @param string   $content   Block markup.
	 * @param string   $attribute Attribute.
	 * @param callable $replace   Gets the attribute's value as a number.
	 */
	private static function replace_spans( string $content, string $attribute, callable $replace ): string {
		return (string) preg_replace_callback(
			'#<span\b(?=[^>]*\b' . $attribute . '=["\']?(?P<id>\d*))[^>]*>(?P<inner>(?:[^<]++|<(?!/?span\b)|<span\b[^>]*>(?P>inner)</span>)*)</span>#is',
			static fn( array $matches ): string => $replace( (int) $matches['id'] ),
			$content
		);
	}

	private static function fold( string $text ): string {
		return mb_strtolower( remove_accents( $text ) );
	}

	/**
	 * The words a text doesn't have.
	 *
	 * @param string[] $words  Folded words.
	 * @param string   $folded Folded text.
	 * @return string[]
	 */
	private static function without( array $words, string $folded ): array {
		return array_filter( $words, static fn( string $word ): bool => ! str_contains( $folded, $word ) );
	}

	/**
	 * The part of a text around its first match.
	 *
	 * @param string $text Text that has some of the words.
	 * @return array<int,array{text:string,match:bool}>
	 */
	private function excerpt( string $text ): array {
		// Folding letter by letter is slow, so go straight to the part that
		// has a match. Parts overlap for words cut by their edges.
		$length = mb_strlen( $text );
		$offset = 0;
		while (
			$offset + self::WINDOW < $length
			&& self::without( $this->words, self::fold( mb_substr( $text, $offset, self::WINDOW + self::LINE_LENGTH ) ) ) === $this->words
		) {
			$offset += self::WINDOW;
		}
		$offset  = max( 0, $offset - self::LETTERS_BEFORE );
		$part    = mb_substr( $text, $offset, self::WINDOW + 3 * self::LINE_LENGTH );
		$matches = $this->matching_letters( $part );
		$letters = mb_str_split( $part );
		$start   = max( 0, (int) array_key_first( $matches ) - self::LETTERS_BEFORE );
		while ( $offset + $start > 0 && ! isset( $matches[ $start ] ) && ( 0 === $start || ' ' !== $letters[ $start - 1 ] ) ) {
			++$start;
		}
		return $this->pieces( $text, $offset + $start, self::LINE_LENGTH );
	}

	/**
	 * Positions of the letters that match a word, in order. Folding can change
	 * a text's length ("ß" is "ss"), so it folds each letter and remembers
	 * where it came from.
	 *
	 * @param string $text Text.
	 * @return array<int,true>
	 */
	private function matching_letters( string $text ): array {
		$folded = '';
		$origin = array();
		foreach ( mb_str_split( $text ) as $index => $letter ) {
			$piece   = self::fold( $letter );
			$folded .= $piece;
			array_push( $origin, ...array_fill( 0, strlen( $piece ), $index ) );
		}
		$matches = array();
		foreach ( $this->words as $word ) {
			$at = strpos( $folded, $word );
			while ( false !== $at ) {
				foreach ( range( $origin[ $at ], $origin[ $at + strlen( $word ) - 1 ] ) as $index ) {
					$matches[ $index ] = true;
				}
				$at = strpos( $folded, $word, $at + strlen( $word ) );
			}
		}
		ksort( $matches );
		return $matches;
	}

	/**
	 * Cuts part of a text where matches start and end.
	 *
	 * @param string $text   Text.
	 * @param int    $start  First letter to keep.
	 * @param int    $length Letters to keep.
	 * @return array<int,array{text:string,match:bool}>
	 */
	private function pieces( string $text, int $start, int $length ): array {
		$part    = mb_substr( $text, $start, $length );
		$matches = $this->matching_letters( $part );
		$pieces  = array();
		foreach ( mb_str_split( $part ) as $index => $letter ) {
			$is_match = isset( $matches[ $index ] );
			$last     = count( $pieces ) - 1;
			if ( $last >= 0 && $pieces[ $last ]['match'] === $is_match ) {
				$pieces[ $last ]['text'] .= $letter;
			} else {
				$pieces[] = array(
					'text'  => $letter,
					'match' => $is_match,
				);
			}
		}
		$ellipsis = array(
			array(
				'text'  => '…',
				'match' => false,
			),
		);
		return array(
			...( $start > 0 ? $ellipsis : array() ),
			...$pieces,
			...( $start + $length < mb_strlen( $text ) ? $ellipsis : array() ),
		);
	}
}
