<?php
/**
 * Points what a Markdown file links to, and the images it shows, at the
 * documents and uploads they came in as.
 *
 * Files name each other by path (`[Plan](../Plan.md)`, `![](photo.png)`) or
 * with wiki links, which go by file name: `[[Plan]]`, `[[Plan#Part|text]]`
 * and `![[photo.png|300]]`. What isn't found stays as typed.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use League\CommonMark\Event\DocumentParsedEvent;
use League\CommonMark\Extension\CommonMark\Node\Block\HtmlBlock;
use League\CommonMark\Extension\CommonMark\Node\Inline\HtmlInline;
use League\CommonMark\Extension\CommonMark\Node\Inline\Image;
use League\CommonMark\Extension\CommonMark\Node\Inline\Link;
use League\CommonMark\Node\Inline\Text;
use League\CommonMark\Parser\Inline\InlineParserInterface;
use League\CommonMark\Parser\Inline\InlineParserMatch;
use League\CommonMark\Parser\InlineParserContext;

final class FileLinks implements InlineParserInterface {

	/** A wiki link: a target, then an optional `#part` and `|text`. */
	private const WIKI = '!?\[\[[^\[\]|#\n]+(?:#[^\[\]|\n]*)?(?:\|[^\[\]\n]+)?\]\](?!\()';

	/**
	 * Address documents have while the text is converted. A file can't guess
	 * it, so it can't point at a document by its ID.
	 *
	 * @var string
	 */
	private string $placeholder;

	/**
	 * Links resolve with the given function. It takes what a file links to,
	 * decoded and without `#part` or `?query`, and whether it's a wiki link.
	 * It returns the ID of a document, or the ID of an attachment, or null.
	 *
	 * @param \Closure $resolve Finds a document or attachment.
	 */
	public function __construct( private \Closure $resolve ) {
		$this->placeholder = 'https://cortext.invalid/' . wp_generate_password( 20, false ) . '/';
	}

	/**
	 * Matches a whole wiki link.
	 */
	public function getMatchDefinition(): InlineParserMatch {
		return InlineParserMatch::regex( self::WIKI );
	}

	/**
	 * Adds the link or image a wiki link stands for, when it finds one.
	 *
	 * @param InlineParserContext $context Where the text is being read.
	 */
	public function parse( InlineParserContext $context ): bool {
		$typed    = $context->getFullMatch();
		$is_shown = str_starts_with( $typed, '!' );
		$parts    = explode( '|', substr( $typed, $is_shown ? 3 : 2, -2 ), 2 );
		// Tables hold the line as `\|`.
		$name  = trim( explode( '#', rtrim( $parts[0], '\\' ), 2 )[0] );
		$label = trim( $parts[1] ?? '' );
		$id    = ( $this->resolve )( $name, true );
		if ( null === $id ) {
			return false;
		}
		$node = $this->is_document( $id )
			? new Link( $this->address( $id, '' === $label || $is_shown ), '' === $label || $is_shown ? $name : $label )
			: $this->file( $id, $is_shown, $label, $name );
		if ( null === $node ) {
			return false;
		}
		$context->getContainer()->appendChild( $node );
		$context->getCursor()->advanceBy( $context->getFullMatchLength() );
		return true;
	}

	/**
	 * A link to an upload, or an image of it.
	 *
	 * @param int    $id       Attachment ID.
	 * @param bool   $is_shown Whether the file shows it.
	 * @param string $label    Text after the line: a size, for an image.
	 * @param string $name     What the file calls it.
	 * @return Link|Image|null Null when it has no address.
	 */
	private function file( int $id, bool $is_shown, string $label, string $name ) {
		if ( ! $is_shown || ! wp_attachment_is_image( $id ) ) {
			$url = (string) wp_get_attachment_url( $id );
			return '' === $url ? null : new Link( $url, '' === $label ? $name : $label );
		}
		$url = self::image_url( $id );
		if ( '' === $url ) {
			return null;
		}
		$has_size = 1 === preg_match( '/^(\d+)(?:x(\d+))?$/', $label, $size );
		$image    = new Image( $url, $has_size ? '' : $label );
		if ( $has_size ) {
			$image->data->set( 'attributes/' . ImageBlock::WIDTH, $size[1] );
			if ( isset( $size[2] ) ) {
				$image->data->set( 'attributes/' . ImageBlock::HEIGHT, $size[2] );
			}
		}
		return $image;
	}

	/**
	 * Points the links and images of a parsed file at what they name.
	 *
	 * @param DocumentParsedEvent $event Parsed file.
	 */
	public function __invoke( DocumentParsedEvent $event ): void {
		// Listed first: replacing a node while walking the tree loses the place.
		foreach ( iterator_to_array( $event->getDocument()->iterator(), false ) as $node ) {
			if ( $node instanceof HtmlBlock || $node instanceof HtmlInline ) {
				$node->setLiteral( $this->in_html( $node->getLiteral() ) );
				continue;
			}
			$id = $node instanceof Link || $node instanceof Image ? $this->find( $node->getUrl() ) : null;
			if ( null === $id ) {
				continue;
			}
			$only  = $node->firstChild();
			$label = $only instanceof Text && $only === $node->lastChild() ? $only->getLiteral() : '';
			if ( $this->is_document( $id ) ) {
				$url = $this->address( $id, html_entity_decode( get_post( $id )->post_title, ENT_QUOTES | ENT_HTML5 ) === $label );
			} elseif ( $node instanceof Image && wp_attachment_is_image( $id ) ) {
				$url = self::image_url( $id );
			} else {
				$url = (string) wp_get_attachment_url( $id );
			}
			if ( '' === $url ) {
				continue;
			}
			if ( $node instanceof Image && ( $this->is_document( $id ) || ! wp_attachment_is_image( $id ) ) ) {
				$node->replaceWith( new Link( $url, '' === $label ? wp_basename( rawurldecode( $node->getUrl() ) ) : $label ) );
				continue;
			}
			$node->setUrl( $url );
			$node->data->remove( 'attributes/' . Images::TYPED );
		}
	}

	/**
	 * Raw HTML with its links and images pointed at what they name.
	 *
	 * @param string $html HTML.
	 */
	private function in_html( string $html ): string {
		$tags = new \WP_HTML_Tag_Processor( $html );
		while ( $tags->next_tag() ) {
			$name = array(
				'A'   => 'href',
				'IMG' => 'src',
			)[ $tags->get_tag() ] ?? '';
			$url  = '' === $name ? null : $tags->get_attribute( $name );
			$id   = is_string( $url ) ? $this->find( $url ) : null;
			if ( null === $id ) {
				continue;
			}
			if ( 'src' === $name ) {
				$to = wp_attachment_is_image( $id ) ? self::image_url( $id ) : '';
			} else {
				$to = $this->is_document( $id ) ? $this->address( $id, false ) : (string) wp_get_attachment_url( $id );
			}
			if ( '' !== $to ) {
				$tags->set_attribute( $name, $to );
			}
		}
		return $tags->get_updated_html();
	}

	/**
	 * Block markup with documents at their address, and links that only say
	 * a document's name as mentions of it.
	 *
	 * @param string $markup Block markup.
	 */
	public function settle( string $markup ): string {
		$place  = preg_quote( $this->placeholder, '#' );
		$markup = (string) preg_replace_callback(
			'#<a href="' . $place . 'mention/(\d+)">.*?</a>#s',
			static fn( array $found ): string => sprintf(
				'<a class="cortext-mention" data-crtxt-mention="%d" href="%s">%s</a>',
				(int) $found[1],
				esc_url( (string) get_permalink( (int) $found[1] ) ),
				esc_html( get_post( (int) $found[1] )->post_title )
			),
			$markup
		);
		return (string) preg_replace_callback(
			'#' . $place . '(?:mention|link)/(\d+)#',
			static fn( array $found ): string => esc_url( (string) get_permalink( (int) $found[1] ) ),
			$markup
		);
	}

	/**
	 * What an address names, or null. One that starts with `/` may be from
	 * the top of the folder the file is in.
	 *
	 * @param string $url Address as typed.
	 */
	private function find( string $url ): ?int {
		if ( ! Links::is_relative( $url ) && ! preg_match( '#^/(?![/\\\\])#', $url ) ) {
			return null;
		}
		return ( $this->resolve )( rawurldecode( (string) preg_replace( '/[?#].*$/s', '', $url ) ), false );
	}

	/**
	 * Address a document has while the text is converted.
	 *
	 * @param int  $id         Document ID.
	 * @param bool $is_mention Whether it becomes a mention.
	 */
	private function address( int $id, bool $is_mention ): string {
		return $this->placeholder . ( $is_mention ? 'mention/' : 'link/' ) . $id;
	}

	/**
	 * Whether an ID is a document's, and not an attachment's.
	 *
	 * @param int $id Post ID.
	 */
	private function is_document( int $id ): bool {
		return 'attachment' !== get_post_type( $id );
	}

	/**
	 * Address of the size an image shows at.
	 *
	 * @param int $id Attachment ID.
	 */
	private static function image_url( int $id ): string {
		return (string) Uploads::url( $id, Uploads::default_size( $id ) );
	}
}
