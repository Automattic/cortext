<?php
/**
 * A document's content as text.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Documents;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\Bookmark;
use Cortext\Block\DataView;
use Cortext\Documents;
use Cortext\Frontend\MentionRenderer;
use Cortext\Frontend\PropertyRenderer;
use Cortext\Mention\Mention;
use Cortext\Templates;
use WP_HTML_Tag_Processor;
use WP_Post;

/**
 * Writes a document's blocks as text for tools that read it, such as AI
 * agents. Headings, lists, to-dos, quotes, code and links keep their Markdown
 * marks, so the outline survives. What a reader could open is named with its
 * ID: a mention reads `[Launch plan, document 12]` and a collection shown in
 * the document reads `[Tasks, collection 34]`.
 */
final class ContentText {

	/** Tags that start and end a paragraph of their own. */
	private const BLOCK_TAGS = array( 'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'TABLE', 'FIGURE', 'FIGCAPTION', 'BLOCKQUOTE', 'PRE', 'DETAILS', 'SUMMARY', 'HR' );

	/**
	 * Renders without `the_content`, whose filters are for the public page:
	 * they add what other plugins show around a post and fetch embeds.
	 *
	 * @param WP_Post $post Document to read.
	 */
	public static function for_document( WP_Post $post ): string {
		// Blocks and property references read the document they're in from here.
		$previous        = $GLOBALS['post'] ?? null;
		$GLOBALS['post'] = $post; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Put back below.
		add_filter( 'pre_render_block', array( self::class, 'replace_block' ), 10, 2 );

		try {
			$html = do_blocks( $post->post_content );
			$html = ( new MentionRenderer( false ) )->refresh_mentions( $html );
			$html = ( new PropertyRenderer() )->refresh_properties( $html );
		} finally {
			remove_filter( 'pre_render_block', array( self::class, 'replace_block' ), 10 );
			$GLOBALS['post'] = $previous; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Puts back the post it had.
		}

		return self::from_html( $html );
	}

	/**
	 * Leaves out the header blocks, and gives the ones whose markup doesn't
	 * read well as text one that does.
	 *
	 * @param string|null         $rendered What another filter rendered.
	 * @param array<string,mixed> $block    Parsed block.
	 */
	public static function replace_block( ?string $rendered, array $block ): ?string {
		$attributes = $block['attrs'];
		if ( in_array( $block['blockName'], Templates::HEADER_BLOCKS, true ) ) {
			return '';
		}
		switch ( $block['blockName'] ) {
			case DataView::BLOCK_NAME:
				return self::collection( (int) ( $attributes['collectionId'] ?? 0 ) );

			case Bookmark::BLOCK_NAME:
				$url   = (string) ( $attributes['url'] ?? '' );
				$title = (string) ( $attributes['title'] ?? '' );
				return sprintf(
					'<p><a href="%1$s">%2$s</a><br>%3$s</p>',
					esc_url( $url ),
					esc_html( '' === $title ? $url : $title ),
					esc_html( (string) ( $attributes['description'] ?? '' ) )
				);

			case 'core/math':
				// Imported equations keep the formula here until the editor saves them.
				return isset( $attributes['latex'] )
					? sprintf( '<p><math data-latex="%s"></math></p>', esc_attr( $attributes['latex'] ) )
					: $rendered;
		}
		return $rendered;
	}

	/**
	 * Names the collection a view shows, which has its own ability to read
	 * its documents.
	 *
	 * @param int $collection_id Collection, or 0.
	 */
	private static function collection( int $collection_id ): string {
		$collection = $collection_id > 0 ? get_post( $collection_id ) : null;
		if ( ! $collection ) {
			return '';
		}
		$name = current_user_can( 'read_post', $collection->ID ) ? ( new Documents() )->post_title( $collection ) . ', ' : '';
		return '<p>' . esc_html( "[{$name}collection {$collection->ID}]" ) . '</p>';
	}

	/**
	 * Writes rendered HTML as text.
	 *
	 * @param string $html Rendered content.
	 */
	private static function from_html( string $html ): string {
		$text   = '';
		$lists  = array(); // Number of the next item of each open list, or 0 for bullets.
		$links  = array(); // Where each open link starts, with its mention ID and address.
		$quotes = array(); // Where each open quote starts.
		$cells  = 0;
		$pre    = null; // Where the open preformatted text starts.
		$fenced = false; // Whether it's code.
		$tags   = new WP_HTML_Tag_Processor( $html );

		while ( $tags->next_token() ) {
			$name   = (string) $tags->get_token_name();
			$closes = $tags->is_tag_closer();

			if ( '#text' === $name ) {
				$piece = $tags->get_modifiable_text();
				if ( null === $pre ) {
					$piece = (string) preg_replace( '/[ \t\r\n\f]+/', ' ', $piece );
					$piece = '' === $text || ctype_space( substr( $text, -1 ) ) ? ltrim( $piece ) : $piece;
				}
				$text .= $piece;
				continue;
			}

			// Decoration, such as a callout's icon, and a file's Download button,
			// which repeats the link next to it.
			$is_decoration = in_array( $name, array( 'DIV', 'SPAN' ), true ) && 'true' === $tags->get_attribute( 'aria-hidden' );
			if ( ! $closes && ( $is_decoration || ( 'A' === $name && $tags->has_class( 'wp-block-file__button' ) ) ) ) {
				self::skip_element( $tags, $name );
				continue;
			}

			// Paragraphs and lists inside a list stay together with it.
			if ( in_array( $name, self::BLOCK_TAGS, true ) && ! ( $lists && in_array( $name, array( 'P', 'UL', 'OL' ), true ) ) ) {
				$text = rtrim( $text ) . "\n\n";
			}

			switch ( $name ) {
				case 'H1':
				case 'H2':
				case 'H3':
				case 'H4':
				case 'H5':
				case 'H6':
					$text .= $closes ? '' : str_repeat( '#', (int) $name[1] ) . ' ';
					break;

				case 'UL':
				case 'OL':
					if ( $closes ) {
						array_pop( $lists );
					} else {
						$lists[] = 'OL' === $name ? max( 1, (int) $tags->get_attribute( 'start' ) ) : 0;
					}
					break;

				case 'LI':
					$depth = count( $lists ) - 1;
					if ( ! $closes && $depth >= 0 ) {
						$mark = $lists[ $depth ] > 0 ? ( $lists[ $depth ]++ ) . '. ' : '- ';
						$text = self::on_new_line( $text ) . str_repeat( '  ', $depth ) . $mark;
					}
					break;

				case 'INPUT':
					if ( 'checkbox' === $tags->get_attribute( 'type' ) ) {
						$text .= null === $tags->get_attribute( 'checked' ) ? '[ ] ' : '[x] ';
					}
					break;

				case 'BLOCKQUOTE':
					if ( ! $closes ) {
						$quotes[] = strlen( $text );
					} elseif ( $quotes ) {
						$start = array_pop( $quotes );
						$quote = trim( substr( $text, $start ) );
						$text  = substr( $text, 0, $start ) . ( '' === $quote ? '' : '> ' . str_replace( "\n", "\n> ", $quote ) . "\n\n" );
					}
					break;

				case 'PRE':
					if ( ! $closes ) {
						$pre    = strlen( $text );
						$fenced = false;
					} elseif ( null !== $pre ) {
						$text = $fenced ? substr( $text, 0, $pre ) . self::fenced( substr( $text, $pre ) ) : $text;
						$pre  = null;
					}
					break;

				case 'CODE':
					$fenced = $fenced || null !== $pre;
					break;

				case 'BR':
					$text .= $cells > 0 ? ' ' : "\n";
					break;

				case 'HR':
					$text .= "---\n\n";
					break;

				case 'TR':
					$cells = 0;
					$text  = $closes ? $text : self::on_new_line( $text );
					break;

				case 'TD':
				case 'TH':
					if ( ! $closes && $cells++ > 0 ) {
						$text .= ' | ';
					}
					break;

				case 'IMG':
					$alt   = trim( (string) $tags->get_attribute( 'alt' ) );
					$text .= '' === $alt ? '[Image]' : "[Image: {$alt}]";
					break;

				case 'VIDEO':
				case 'AUDIO':
					$url   = (string) $tags->get_attribute( 'src' );
					$text .= $closes ? '' : self::link( 'VIDEO' === $name ? 'Video' : 'Audio', 0, $url );
					break;

				case 'MATH':
					$latex = self::latex( $tags );
					$text .= '' === $latex ? '' : "\${$latex}\$";
					break;

				case 'A':
					if ( ! $closes ) {
						$links[] = array( strlen( $text ), (int) $tags->get_attribute( Mention::ATTRIBUTE ), (string) $tags->get_attribute( 'href' ) );
					} elseif ( $links ) {
						list( $start, $id, $url ) = array_pop( $links );

						$text = substr( $text, 0, $start ) . self::link( substr( $text, $start ), $id, $url );
					}
					break;
			}
		}

		// Code keeps its blank lines and trailing spaces, so fences are skipped.
		$fence = '^([> ]*)(`{3,})\n.*?^\1\2$(*SKIP)(*FAIL)|';
		return trim( (string) preg_replace( array( "/{$fence}[ \\t]+$/ms", "/{$fence}\\n{3,}/ms" ), array( '', "\n\n" ), $text ) );
	}

	/**
	 * Moves past an element and everything in it.
	 *
	 * @param WP_HTML_Tag_Processor $tags At the opening tag. Ends at the closing one.
	 * @param string                $name Tag name.
	 */
	private static function skip_element( WP_HTML_Tag_Processor $tags, string $name ): void {
		$depth = 1;
		while ( $depth > 0 && $tags->next_token() ) {
			if ( $name === $tags->get_token_name() ) {
				$depth += $tags->is_tag_closer() ? -1 : 1;
			}
		}
	}

	/**
	 * Code between Markdown fences, longer than any in the code itself.
	 *
	 * @param string $code Code.
	 */
	private static function fenced( string $code ): string {
		$code = trim( $code, "\n" );
		if ( '' === $code ) {
			return '';
		}
		preg_match_all( '/`{3,}/', $code, $ticks );
		$fence = str_repeat( '`', max( array( 2, ...array_map( 'strlen', $ticks[0] ) ) ) + 1 );
		return "{$fence}\n{$code}\n{$fence}\n\n";
	}

	/**
	 * The LaTeX of a formula, skipping the symbols it's drawn with.
	 *
	 * @param WP_HTML_Tag_Processor $tags At the opening `math` tag. Ends at the closing one.
	 */
	private static function latex( WP_HTML_Tag_Processor $tags ): string {
		$latex         = (string) $tags->get_attribute( 'data-latex' );
		$in_annotation = false;
		while ( $tags->next_token() && 'MATH' !== $tags->get_token_name() ) {
			if ( 'ANNOTATION' === $tags->get_token_name() ) {
				$in_annotation = ! $tags->is_tag_closer();
			} elseif ( $in_annotation && '' === $latex ) {
				$latex = $tags->get_modifiable_text();
			}
		}
		return trim( $latex );
	}

	/**
	 * Text ready for a new line: right after a blank one, or on the next.
	 *
	 * @param string $text Text so far.
	 */
	private static function on_new_line( string $text ): string {
		return str_ends_with( $text, "\n\n" ) ? $text : rtrim( $text ) . "\n";
	}

	/**
	 * A mention with the ID of its document, or a link with its address.
	 *
	 * @param string $label       Text of the link.
	 * @param int    $document_id Mentioned document, or 0.
	 * @param string $url         Address it opens.
	 */
	private static function link( string $label, int $document_id, string $url ): string {
		if ( $document_id > 0 ) {
			return "[{$label}, document {$document_id}]";
		}
		$has_address = '' !== trim( $label ) && '' !== $url && ! str_starts_with( $url, '#' ) && $label !== $url;
		return $has_address ? "[{$label}]({$url})" : $label;
	}
}
