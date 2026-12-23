<?php
/**
 * Integration tests for files in the folder that aren't images: audio,
 * video, PDFs and the rest, in blocks, links and files properties, and for
 * galleries.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Markdown\Blocks;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderFiles;
use Cortext\Markdown\FolderSync;
use Cortext\Markdown\FolderWork;
use Cortext\PostType\Document;
use Cortext\PostType\Template;
use Cortext\Templates;

final class Test_Folder_Files extends Folder_Test_Case {

	/**
	 * Blocks and how the file has them. `{fado.mp3}` is the file's address
	 * in uploads, and `{fado.mp3:id}` its ID.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function blocks(): array {
		$audio = static fn( string $attrs = '', string $tag = '', string $after = '', string $css = '' ): string => '<!-- wp:audio {"id":{fado.mp3:id}' . $attrs . '} --><figure class="wp-block-audio' . $css . '"><audio controls src="{fado.mp3}"' . $tag . '></audio>' . $after . '</figure><!-- /wp:audio -->';
		$video = static fn( string $attrs = '', string $tag = 'controls src="{ride.mp4}"', string $after = '' ): string => '<!-- wp:video {"id":{ride.mp4:id}' . $attrs . '} --><figure class="wp-block-video"><video ' . $tag . '></video>' . $after . '</figure><!-- /wp:video -->';
		$file  = static fn( string $name, string $attrs = '', string $before = '', string $link = '', ?string $button = 'Download', string $label = '' ): string => '<!-- wp:file {"id":{' . $name . ':id},"href":"{' . $name . '}"' . $attrs . '} --><div class="wp-block-file">' . $before . '<a id="wp-block-file--media-1b2c" href="{' . $name . '}"' . $link . '>' . ( '' === $label ? $name : $label ) . '</a>' . ( null === $button ? '' : '<a href="{' . $name . '}" class="wp-block-file__button wp-element-button" download aria-describedby="wp-block-file--media-1b2c">' . $button . '</a>' ) . '</div><!-- /wp:file -->';
		$pdf   = static fn( int $height ): string => '<object class="wp-block-file__embed" data="{plan.pdf}" type="application/pdf" style="width:100%;height:' . $height . 'px" aria-label="plan.pdf"></object>';
		$cap   = static fn( string $text ): string => '<figcaption class="wp-element-caption">' . $text . '</figcaption>';
		return array(
			'audio'                      => array( $audio(), '![fado.mp3](attachments/fado.mp3)' ),
			'audio, caption'             => array( $audio( '', '', $cap( 'At "night"' ) ), '![fado.mp3](attachments/fado.mp3 "At \"night\"")' ),
			'audio, rich caption'        => array( $audio( '', '', $cap( 'At <em>night</em>' ) ), '![fado.mp3](attachments/fado.mp3 "At night")<!-- audio {"caption":"At \u003cem\u003enight\u003c/em\u003e"} -->' ),
			'audio, settings'            => array( $audio( ',"align":"wide"', ' autoplay loop preload="auto"', '', ' alignwide' ), '![fado.mp3](attachments/fado.mp3)<!-- audio {"align":"wide","autoplay":true,"loop":true,"preload":"auto"} -->' ),
			'video'                      => array( $video(), '![ride.mp4](attachments/ride.mp4)' ),
			'video, settings and poster' => array( $video( '', 'autoplay loop muted poster="{tram.png}" src="{ride.mp4}" playsinline', $cap( 'Up' ) ), '![ride.mp4](attachments/ride.mp4 "Up")<!-- video {"autoplay":true,"controls":false,"loop":true,"muted":true,"playsInline":true,"poster":"attachments/tram.png"} -->' ),
			'PDF with preview'           => array( $file( 'plan.pdf', ',"displayPreview":true', $pdf( 600 ) ), '![plan.pdf](attachments/plan.pdf)' ),
			'PDF, another height'        => array( $file( 'plan.pdf', ',"displayPreview":true,"previewHeight":320', $pdf( 320 ) ), '![plan.pdf](attachments/plan.pdf#height=320)' ),
			'PDF without preview'        => array( $file( 'plan.pdf', ',"displayPreview":false' ), '[plan.pdf](attachments/plan.pdf)' ),
			'another file'               => array( $file( 'maps.zip', '', '', '', 'Download', 'All [the] maps' ), '[All \[the\] maps](attachments/maps.zip)' ),
			'a file without its button'  => array( $file( 'maps.zip', ',"showDownloadButton":false', '', ' target="_blank" rel="noreferrer noopener"', null ), '[maps.zip](attachments/maps.zip)<!-- file {"button":false,"target":"_blank"} -->' ),
			'a file, another button'     => array( $file( 'maps.zip', '', '', '', 'Get it' ), '[maps.zip](attachments/maps.zip)<!-- file {"button":"Get it"} -->' ),
			'a link in text'             => array( '<!-- wp:paragraph --><p>See <a href="{plan.pdf}">the <strong>plan</strong></a>.</p><!-- /wp:paragraph -->', 'See [the **plan**](attachments/plan.pdf).' ),
			'a link alone'               => array( '<!-- wp:paragraph --><p><a href="{plan.pdf}">The plan</a></p><!-- /wp:paragraph -->', '[The plan](attachments/plan.pdf)<!-- link -->' ),
			'a link in a list'           => array( '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li><a href="{plan.pdf}">The plan</a></li><!-- /wp:list-item --></ul><!-- /wp:list -->', '- [The plan](attachments/plan.pdf)' ),
			'a link with its own look'   => array( '<!-- wp:paragraph --><p><a href="{plan.pdf}"><strong>The plan</strong></a></p><!-- /wp:paragraph -->', '[**The plan**](attachments/plan.pdf)' ),
			'files one after another'    => array( $file( 'maps.zip' ) . "\n\n" . $audio() . "\n\n" . $file( 'plan.pdf' ), "[maps.zip](attachments/maps.zip)\n\n![fado.mp3](attachments/fado.mp3)\n\n[plan.pdf](attachments/plan.pdf)" ),
			'audio in a quote'           => array( '<!-- wp:quote --><blockquote class="wp-block-quote">' . $audio() . '</blockquote><!-- /wp:quote -->', '> ![fado.mp3](attachments/fado.mp3)' ),
			'a file with a rich name'    => array( $file( 'maps.zip', '', '', '', 'Download', 'All <em>maps</em>' ), '[All maps](attachments/maps.zip)<!-- file {"name":"All \u003cem\u003emaps\u003c/em\u003e"} -->' ),
			'gallery'                    => array( self::gallery( ',"linkTo":"none"' ), "![A](attachments/tram.png)\n![B](attachments/flag.png)<!-- gallery -->" ),
			'gallery, settings'          => array( self::gallery( ',"columns":2,"imageCrop":false,"linkTo":"none","align":"wide"', 'wp-block-gallery alignwide has-nested-images columns-2', '<figcaption class="blocks-gallery-caption wp-element-caption">Our <strong>trip</strong></figcaption>' ), "![A](attachments/tram.png)\n![B](attachments/flag.png)" . '<!-- gallery {"align":"wide","caption":"Our \u003cstrong\u003etrip\u003c/strong\u003e","columns":2,"imageCrop":false} -->' ),
		);
	}

	private static function gallery( string $attrs, string $css = 'wp-block-gallery has-nested-images columns-default is-cropped', string $after = '' ): string {
		$image = static fn( string $name, string $alt ): string => '<!-- wp:image {"id":{' . $name . ':id},"sizeSlug":"full","linkDestination":"none"} --><figure class="wp-block-image size-full"><img src="{' . $name . '}" alt="' . $alt . '" class="wp-image-{' . $name . ':id}"/></figure><!-- /wp:image -->';
		return '<!-- wp:gallery {' . ltrim( $attrs, ',' ) . '} --><figure class="' . $css . '">' . $image( 'tram.png', 'A' ) . "\n\n" . $image( 'flag.png', 'B' ) . $after . '</figure><!-- /wp:gallery -->';
	}

	/**
	 * The file has it in plain Markdown, reading it back changes nothing,
	 * and a rebuild from the files alone makes the same block.
	 *
	 * @dataProvider blocks
	 *
	 * @param string $block    Block.
	 * @param string $expected Markdown.
	 */
	public function test_a_block_goes_to_the_file_and_back( string $block, string $expected ): void {
		$content = $this->fill( $block );
		$id      = $this->page( 'Trip', 'x' );
		$this->set_content( $id, $content );
		$this->start();

		$this->assertStringEndsWith( "---\n\n" . $expected . "\n", $this->read( 'Trip.md' ) );
		$this->append( 'Trip.md', "\nMore.\n" );
		$this->ingest( 'Trip.md' );
		$now = get_post( $id )->post_content;
		$this->assertStringContainsString( 'More.', $now );
		$this->assertStringContainsString( Blocks::comparable( $content ), Blocks::comparable( $now ) );
		$this->put( 'Copy.md', $expected . "\n" );
		$this->sync();
		$this->assertSame( self::markup( $content ), self::markup( get_post( $this->id( 'Copy' ) )->post_content ) );
		$this->edit_after( $id, 'Again.' );
		$this->assertStringContainsString( "---\n\n" . $expected . "\n", $this->read( 'Trip.md' ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	/**
	 * A block's markup, without what can differ in the same block: the order
	 * of its attributes, its random ID and what's the default.
	 *
	 * @param string $content Block markup.
	 */
	private static function markup( string $content ): string {
		$content = preg_replace( array( '/<!-- wp:\S+ \{[^\n]*?\} \/-->/', '/file--media-\w+/', '/>\s+</' ), array( '', 'file--media', '><' ), $content );
		$content = preg_replace_callback(
			'/<!-- wp:(\S+) (\{.*?\}) -->/',
			static function ( array $found ): string {
				$attrs = json_decode( $found[2], true );
				if ( false === ( $attrs['displayPreview'] ?? null ) ) {
					unset( $attrs['displayPreview'] );
				}
				ksort( $attrs );
				return '<!-- wp:' . $found[1] . ' ' . wp_json_encode( $attrs ) . ' -->';
			},
			$content
		);
		return trim(
			preg_replace_callback(
				'/<(\w+)((?: [\w-]+(?:="[^"]*")?)+)(\/?)>/',
				static function ( array $found ): string {
					preg_match_all( '/[\w-]+(?:="[^"]*")?/', $found[2], $attrs );
					sort( $attrs[0] );
					return '<' . $found[1] . ' ' . implode( ' ', $attrs[0] ) . '>';
				},
				$content
			)
		);
	}

	/**
	 * What Obsidian and people write, and the block it becomes. All go back
	 * as typed.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function typed(): array {
		return array(
			'audio, embedded'         => array( '![[fado.mp3]]', 'wp:audio' ),
			'audio, with a name'      => array( '![Fado at night](in/fado.mp3)', 'wp:audio' ),
			'video, embedded'         => array( '![[in/ride.mp4|300]]', 'wp:video' ),
			'PDF, embedded'           => array( '![[plan.pdf]]', 'wp-block-file__embed' ),
			'PDF, a page and height'  => array( '![[plan.pdf#page=2&height=320]]', '"previewHeight":320' ),
			'PDF, linked'             => array( '[[plan.pdf]]', 'wp:file' ),
			'PDF, linked with a text' => array( '[[plan.pdf|The plan]]', '>The plan</a>' ),
			'by its name only'        => array( '[The plan](plan.pdf)', 'wp:file' ),
			'a zip, embedded'         => array( '![Maps](in/maps.zip)', 'wp:file' ),
			'in the text'             => array( 'Hear ![[fado.mp3]] and ![it](in/fado.mp3), see [[plan.pdf]] or [this](<in/plan.pdf>).', '<p>Hear <a href=' ),
			'in a list'               => array( "- ![[fado.mp3]]\n- [[plan.pdf]]", 'wp:list' ),
			'an image and audio'      => array( "![[tram.png]]\n![[fado.mp3]]", 'wp:audio' ),
			'in a quote'              => array( "> ![[fado.mp3]]\n>\n> [[plan.pdf]]", 'wp:audio' ),
			'images on one line'      => array( '![[tram.png]] ![[tram.png|40]]<!-- gallery {"columns":2} -->', 'wp:gallery' ),
		);
	}

	/**
	 * What others write shows as blocks and stays as typed.
	 *
	 * @dataProvider typed
	 *
	 * @param string $typed  As typed.
	 * @param string $within What the document has.
	 */
	public function test_what_others_write_shows_and_stays_as_typed( string $typed, string $within ): void {
		$this->start();
		foreach ( array( 'fado.mp3', 'ride.mp4', 'plan.pdf', 'maps.zip', 'tram.png' ) as $name ) {
			$this->bring( 'in/' . $name );
		}
		$this->put( 'Trip.md', $typed . "\n" );
		$this->sync();
		$id      = $this->id( 'Trip' );
		$content = get_post( $id )->post_content;
		$this->assertStringContainsString( $within, $content );
		$this->assertStringContainsString( '/uploads/', $content );
		$this->assertStringNotContainsString( 'cortext.invalid', $content );

		$this->edit_after( $id, 'More.' );
		$this->assertStringContainsString( "---\n\n" . $typed . "\n\nMore.\n", $this->read( 'Trip.md' ) );
		$this->assertDirectoryDoesNotExist( $this->root . '/attachments' );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_a_files_property_is_links_and_follows_the_file(): void {
		$books = $this->collection( 'Books' );
		$field = $this->files_field( $books );
		$plan  = $this->upload( 'plan.pdf' );
		$fado  = $this->upload( 'fado.mp3' );
		$id    = $this->row( $books, 'Dune', $field, array( $plan, $fado ) );
		$this->start();
		$this->assertStringContainsString( "Tickets: ['[plan.pdf](../attachments/plan.pdf)','[fado.mp3](../attachments/fado.mp3)']", str_replace( '"', "'", $this->read( 'Books/Dune.md' ) ) );

		// Obsidian changes the link when it renames the file.
		rename( $this->root . '/attachments/plan.pdf', $this->root . '/attachments/the plan.pdf' );
		$this->put( 'Books/Dune.md', str_replace( '[plan.pdf](../attachments/plan.pdf)', '[the plan.pdf](../attachments/the%20plan.pdf)', $this->read( 'Books/Dune.md' ) ) );
		$this->sync();
		$this->assertSame( array( $plan, $fado ), $this->values( $id, $field ) );
		$this->assertFileDoesNotExist( $this->root . '/attachments/plan.pdf' );

		// Typed by hand, with one that comes later.
		$this->bring( 'maps.zip' );
		$typed = 'Tickets: ["[[maps.zip]]", "[[late.pdf]]"]';
		$this->put( 'Books/Dune.md', preg_replace( '/^Tickets:.*$/m', $typed, $this->read( 'Books/Dune.md' ) ) );
		$this->sync();
		$this->assertSame( array( $plan, $fado ), $this->values( $id, $field ), 'Kept until all are there.' );
		$this->bring( 'late.pdf', 'plan.pdf', '% late' );
		$this->sync();
		$this->assertSame( array( 'maps', 'late' ), array_map( 'get_the_title', $this->values( $id, $field ) ) );
		$this->edit_after( $id, 'More.' );
		$this->assertStringContainsString( $typed, $this->read( 'Books/Dune.md' ) );

		// Removed there, removed here; the file stays.
		$this->put( 'Books/Dune.md', preg_replace( "/^Tickets:.*\n/m", '', $this->read( 'Books/Dune.md' ) ) );
		$this->sync();
		$this->assertSame( array(), $this->values( $id, $field ) );
		$this->assertFileExists( $this->root . '/maps.zip' );
	}

	public function test_a_template_has_its_files_too(): void {
		$books    = $this->collection( 'Books' );
		$field    = $this->files_field( $books );
		$plan     = $this->upload( 'plan.pdf' );
		$template = ( new Templates() )->create(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $books,
				'title'         => 'Novel',
				'content'       => $this->fill( self::blocks()['audio'][0] ),
				'field_values'  => array( 'field-' . $field => array( $plan ) ),
			)
		);
		$template = is_array( $template ) ? (int) $template['id'] : ( is_object( $template ) ? (int) $template->ID : (int) $template );
		$this->start();
		$file = $this->read( 'Books/.templates/Novel.md' );
		$this->assertStringContainsString( '[plan.pdf](../../attachments/plan.pdf)', $file );
		$this->assertStringContainsString( '![fado.mp3](../../attachments/fado.mp3)', $file );
		// Its files are used, so they stay.
		$this->assertFalse( wp_delete_attachment( $plan, true ) );

		$this->put( 'Books/.templates/Novel.md', $file . "\nMore.\n" );
		$this->sync();
		$this->assertStringContainsString( 'More.', get_post( $template )->post_content );
		$this->assertSame( array( $plan ), array_map( 'intval', (array) get_post_meta( $template, Template::META_FIELD_VALUES, true )[ 'field-' . $field ] ) );
	}

	/** Edited, renamed, deleted and late, as images. */
	public function test_what_happens_to_a_file_outside_reaches_cortext(): void {
		$id = $this->page( 'Trip', 'x' );
		$this->set_content( $id, $this->fill( self::blocks()['PDF with preview'][0] ) );
		$plan = $this->last_attachment();
		$this->start();

		$this->bring( 'attachments/plan.pdf', 'plan.pdf', '% second' );
		$this->sync();
		$this->assertStringContainsString( '% second', (string) file_get_contents( (string) get_attached_file( $plan ) ) );
		$this->assertSame( 4, substr_count( get_post( $id )->post_content, (string) wp_get_attachment_url( $plan ) ) );
		$this->assertStringContainsString( '![plan.pdf](attachments/plan.pdf)', $this->read( 'Trip.md' ) );

		rename( $this->root . '/attachments/plan.pdf', $this->root . '/Plan B.pdf' );
		$this->sync();
		$this->sync();
		$this->assertStringContainsString( '![plan.pdf](Plan%20B.pdf)', $this->read( 'Trip.md' ) );
		$this->assertFileDoesNotExist( $this->root . '/attachments/plan.pdf' );

		unlink( $this->root . '/Plan B.pdf' );
		$this->sync();
		$this->assertStringContainsString( '% second', $this->read( 'Plan B.pdf' ) );
		$this->assertSame( 1, $this->count_images() );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );

		$this->put( 'Late.md', "![Song](later.mp3)\n" );
		$this->sync();
		$late = $this->id( 'Late' );
		$this->assertStringContainsString( 'href="later.mp3"', get_post( $late )->post_content );
		$this->edit_after( $late, 'More.' );
		$this->assertStringContainsString( "\n\n![Song](later.mp3)\n\nMore.\n", $this->read( 'Late.md' ) );
		$this->bring( 'later.mp3', 'fado.mp3' );
		$this->sync();
		$this->assertStringContainsString( 'wp:audio', get_post( $late )->post_content );
	}

	/**
	 * Files cut at a point, or with an end that hasn't come.
	 *
	 * @return array<string,array{0:string,1:float}>
	 */
	public static function halves(): array {
		$halves = array();
		foreach ( array( 'plan.pdf', 'maps.zip', 'ride.mp4', 'bell.wav' ) as $name ) {
			$halves[ $name . ', nothing' ] = array( $name, 0.0 );
			$halves[ $name . ', half' ]    = array( $name, 0.5 );
			$halves[ $name . ', nearly' ]  = array( $name, 0.98 );
		}
		return $halves;
	}

	/**
	 * Half a file never takes the place of a whole one.
	 *
	 * @dataProvider halves
	 *
	 * @param string $name Name.
	 * @param float  $part How much of it is there.
	 */
	public function test_half_a_file_never_replaces_a_whole_one( string $name, float $part ): void {
		$id   = $this->page( 'Trip', 'x' );
		$file = $this->upload( $name );
		$this->set_content( $id, '<!-- wp:paragraph --><p>See <a href="' . wp_get_attachment_url( $file ) . '">it</a>.</p><!-- /wp:paragraph -->' );
		$this->start();
		$before = (string) file_get_contents( (string) get_attached_file( $file ) );
		$next   = self::contents( $name, 7 );
		$this->put( 'attachments/' . $name, substr( $next, 0, (int) ( strlen( $next ) * $part ) ) );
		touch( $this->root . '/attachments/' . $name, time() - 60 );
		$this->sync();
		$this->assertSame( $before, file_get_contents( (string) get_attached_file( $file ) ) );
		$this->assertSame( (int) ( strlen( $next ) * $part ), filesize( $this->root . '/attachments/' . $name ) );

		$this->bring( 'attachments/' . $name, $name, '', 7 );
		$this->sync();
		$this->assertSame( $next, file_get_contents( (string) get_attached_file( $file ) ) );
	}

	/** Nothing in these says where they end, so they have to be still for a moment. */
	public function test_a_file_still_being_written_waits_and_says_so(): void {
		$this->start();
		$this->put( 'Song.md', "![[fado.mp3]]\n" );
		$this->put( 'fado.mp3', substr( self::contents( 'fado.mp3' ), 0, 500 ) );
		$answer = Abilities::dispatch( 'POST', '/cortext/v1/folder/changes', array( 'paths' => array( 'Song.md', 'fado.mp3' ) ) );
		$this->assertSame( array( 'fado.mp3' ), $answer['unsettled'] );
		$this->assertSame( 0, $this->count_images() );

		$this->bring( 'fado.mp3' );
		$answer = Abilities::dispatch( 'POST', '/cortext/v1/folder/changes', array( 'paths' => array( 'fado.mp3' ) ) );
		$this->assertSame( array(), $answer['unsettled'] );
		$this->assertStringContainsString( 'wp:audio', get_post( $this->id( 'Song' ) )->post_content );
		$this->assertSame( self::contents( 'fado.mp3' ), file_get_contents( (string) get_attached_file( $this->last_attachment() ) ) );
	}

	/**
	 * Files that never go to uploads.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function unwelcome(): array {
		return array(
			'a page'                  => array( 'page.html', '<p>Hi</p>' ),
			'a script'                => array( 'run.js', 'alert( 1 )' ),
			'PHP'                     => array( 'run.php', '<?php echo 1;' ),
			'a drawing with a script' => array( 'draw.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert( 1 )</script></svg>' ),
			'a page called a PDF'     => array( 'fake.pdf', "<!DOCTYPE html><html><body><script>alert( 1 )</script></body></html>\n%%EOF" ),
			'a page called a song'    => array( 'fake.mp3', '<!DOCTYPE html><html><body>Hi</body></html>' ),
			'PHP called an image'     => array( 'fake.png', '<?php echo 1;' ),
			'empty'                   => array( 'empty.csv', '' ),
			'in a hidden folder'      => array( '.secret/plan.pdf', '' ),
		);
	}

	/**
	 * What nobody should get from the folder stays there as text.
	 *
	 * @dataProvider unwelcome
	 *
	 * @param string $path     Path.
	 * @param string $contents Contents.
	 */
	public function test_some_files_are_never_copied( string $path, string $contents ): void {
		$this->start();
		$this->put( $path, str_starts_with( $path, '.secret' ) ? self::contents( 'plan.pdf' ) : $contents );
		touch( $this->root . '/' . $path, time() - 60 );
		$text = "See [it]($path) and ![it]($path).\n\n[it]($path)\n\n![it]($path)\n";
		$this->put( 'Trip.md', $text );
		$this->sync();
		$this->assertSame( 0, $this->count_images() );
		$this->edit_after( $this->id( 'Trip' ), 'More.' );
		$this->assertStringContainsString( $text . "\nMore.\n", $this->read( 'Trip.md' ) );
	}

	public function test_a_file_out_of_the_folder_is_never_copied(): void {
		$this->start();
		$out = sys_get_temp_dir() . '/cortext-out-' . wp_generate_password( 6, false ) . '.pdf';
		file_put_contents( $out, self::contents( 'plan.pdf' ) );
		symlink( $out, $this->root . '/link.pdf' );
		$this->put( 'Trip.md', '[a](link.pdf) [b](../' . basename( $out ) . ") [c]($out)\n" );
		$this->sync();
		unlink( $out );
		$this->assertSame( 0, $this->count_images() );
	}

	/** What the owner can't open doesn't go in, and goes when they no longer can. */
	public function test_only_files_the_owner_can_open_are_in_the_folder(): void {
		$other  = wp_insert_user(
			array(
				'user_login' => 'other',
				'user_pass'  => 'x',
				'role'       => 'editor',
			)
		);
		$owner  = wp_insert_user(
			array(
				'user_login' => 'owner',
				'user_pass'  => 'x',
				'role'       => 'author',
			)
		);
		$secret = $this->page( 'Secret', 'x' );
		wp_update_post(
			array(
				'ID'          => $secret,
				'post_author' => $other,
				'post_status' => 'private',
			)
		);
		$plan = $this->upload( 'plan.pdf', $secret );
		$fado = $this->upload( 'fado.mp3' );
		$mine = $this->page( 'Mine', 'x' );
		$this->set_content( $mine, '<!-- wp:paragraph --><p>See <a href="' . wp_get_attachment_url( $plan ) . '">it</a> and <a href="' . wp_get_attachment_url( $fado ) . '">that</a>.</p><!-- /wp:paragraph -->' );
		wp_update_post(
			array(
				'ID'          => $mine,
				'post_author' => $owner,
			)
		);
		wp_set_current_user( $owner );
		Folder::choose( $this->root, $owner );
		( new FolderSync() )->start( true );
		$this->assertFileDoesNotExist( $this->root . '/attachments/plan.pdf' );
		$this->assertFileExists( $this->root . '/attachments/fado.mp3' );
		$this->assertStringContainsString( (string) wp_get_attachment_url( $plan ), $this->read( 'Mine.md' ) );
	}

	public function test_a_document_that_leaves_takes_its_files_along(): void {
		$books = $this->collection( 'Books' );
		$field = $this->files_field( $books );
		$plan  = $this->upload( 'plan.pdf' );
		$fado  = $this->upload( 'fado.mp3' );
		$id    = $this->row( $books, 'Dune', $field, array( $plan, $fado ) );
		$other = $this->row( $books, 'Emma', $field, array( $fado ) );
		$this->start();
		$this->assertFileExists( $this->root . '/attachments/plan.pdf' );
		FolderFiles::release( $id );
		$this->assertFileDoesNotExist( $this->root . '/attachments/plan.pdf' );
		$this->assertFileExists( $this->root . '/attachments/fado.mp3' );
		$this->assertSame( array( $fado ), $this->values( $other, $field ) );
	}

	/** Settings Markdown has no place for keep the whole block. */
	public function test_a_block_with_more_than_markdown_says_is_kept_whole(): void {
		$content = $this->fill( '<!-- wp:video {"id":{ride.mp4:id}} --><figure class="wp-block-video"><video controls src="{ride.mp4}"><track src="{ride.mp4}" kind="subtitles" srclang="pt" label="PT"/></video></figure><!-- /wp:video -->' );
		$id      = $this->page( 'Trip', 'x' );
		$this->set_content( $id, $content );
		$this->start();
		$file = $this->read( 'Trip.md' );
		$this->assertStringContainsString( '```block', $file );
		$this->assertStringContainsString( 'src="attachments/ride.mp4"', $file );
		$this->put( 'Copy.md', preg_replace( '/^---.*?---\n/s', '', $file ) );
		$this->sync();
		$this->assertSame( self::markup( $content ), self::markup( get_post( $this->id( 'Copy' ) )->post_content ) );
	}

	/** The size of a video is its file's, which WordPress adds when it shows it. */
	public function test_a_videos_own_size_is_not_a_setting(): void {
		$ride  = $this->upload( 'ride.mp4' );
		$block = static fn( string $style ): string => '<!-- wp:video {"id":' . $ride . ',"width":640,"height":360} --><figure class="wp-block-video"><video controls src="' . wp_get_attachment_url( $ride ) . '" width="640" height="360" style="aspect-ratio:' . $style . '"></video></figure><!-- /wp:video -->';
		$id    = $this->page( 'Trip', 'x' );
		$other = $this->page( 'Other', 'x' );
		$this->set_content( $id, $block( '640 / 360' ) );
		$this->set_content( $other, $block( 'auto 640 / 360' ) );
		$this->start();
		$this->assertStringContainsString( '```block', $this->read( 'Trip.md' ), 'Not its own.' );

		wp_update_attachment_metadata(
			$ride,
			array(
				'width'  => 640,
				'height' => 360,
			)
		);
		$this->edit_after( $id, 'More.' );
		$this->edit_after( $other, 'More.' );
		foreach ( array( 'Trip.md', 'Other.md' ) as $path ) {
			$this->assertStringContainsString( "---\n\n![ride.mp4](attachments/ride.mp4)\n\nMore.\n", $this->read( $path ) );
		}
		$this->append( 'Trip.md', "\nAgain.\n" );
		$this->ingest( 'Trip.md' );
		$this->assertStringContainsString( 'Again.', get_post( $id )->post_content );
	}

	/** The files alone make the same documents, blocks and properties. */
	public function test_a_rebuild_brings_every_file_back(): void {
		$books  = $this->collection( 'Books' );
		$field  = $this->files_field( $books );
		$plan   = $this->upload( 'plan.pdf' );
		$maps   = $this->upload( 'maps.zip' );
		$row    = $this->row( $books, 'Dune', $field, array( $plan, $maps ) );
		$blocks = implode( "\n\n", array_map( array( $this, 'fill' ), array_column( self::blocks(), 0 ) ) );
		$this->set_content( $row, $blocks );
		$this->start();
		$files = $this->files();
		$urls  = array_map( 'wp_get_attachment_url', $this->values( $row, $field ) );

		( new FolderSync() )->rebuild();
		$again = $this->id( 'Dune' );
		$this->assertNotSame( $row, $again );
		$this->assertSame( self::markup( $blocks ), self::markup( get_post( $again )->post_content ) );
		$this->assertSame( $urls, array_map( 'wp_get_attachment_url', $this->values( $again, (int) Document::collection_field_ids( $this->id( 'Books' ) )[0] ) ) );
		$this->assertSame( $files, $this->files() );
	}

	/** What's said about a file waits with it. */
	public function test_settings_wait_for_a_late_file(): void {
		$typed = "![Song](later.mp3 \"At night\")<!-- audio {\"loop\":true} -->\n\n[Maps](late.zip)<!-- file {\"button\":false} -->\n\n![[a.png]] ![[late.png]]<!-- gallery {\"columns\":2} -->\n";
		$this->start();
		$this->bring( 'a.png' );
		$this->put( 'Late.md', $typed );
		$this->sync();
		$id = $this->id( 'Late' );
		$this->edit_after( $id, 'More.' );
		$this->assertStringContainsString( "---\n\n" . $typed . "\nMore.\n", $this->read( 'Late.md' ) );
		foreach ( array( 'later.mp3', 'late.zip', 'late.png' ) as $name ) {
			$this->bring( $name );
		}
		$this->sync();
		$content = get_post( $id )->post_content;
		$this->assertMatchesRegularExpression( '/<audio[^>]* loop/', $content );
		$this->assertStringContainsString( '"showDownloadButton":false', $content );
		$this->assertStringContainsString( 'wp:gallery {"columns":2', $content );
		$this->edit_after( $id, 'Again.' );
		$this->assertStringContainsString( "---\n\n" . $typed . "\nMore.\n\nAgain.\n", $this->read( 'Late.md' ) );
	}

	/** A file that isn't there yet isn't a document to create. */
	public function test_a_missing_file_is_not_a_missing_document(): void {
		$id = $this->page( 'Trip', 'x' );
		$this->start();
		$this->assertSame( array( 'Plan' ), ( new FolderSync() )->missing( $id, array( 'late.pdf', 'Plan', 'in/song.MP3' ) ) );
	}

	/** One the media library takes and the folder doesn't keeps its address, and its block. */
	public function test_a_file_too_large_keeps_its_block(): void {
		$id    = $this->page( 'Trip', 'x' );
		$block = $this->fill( self::blocks()['another file'][0] );
		$this->set_content( $id, $block );
		$zip = (string) get_attached_file( $this->last_attachment() );
		$big = fopen( $zip, 'r+' );
		ftruncate( $big, FolderFiles::LIMIT + 1 );
		fclose( $big );
		$this->start();
		$this->assertDirectoryDoesNotExist( $this->root . '/attachments' );
		$this->append( 'Trip.md', "\nMore.\n" );
		$this->ingest( 'Trip.md' );
		$this->assertStringContainsString( \Cortext\Markdown\Blocks::comparable( $block ), \Cortext\Markdown\Blocks::comparable( get_post( $id )->post_content ) );
	}

	public function test_a_cover_is_only_ever_an_image(): void {
		$this->start();
		$this->bring( 'plan.pdf' );
		$this->put( 'Trip.md', "---\ncover: plan.pdf\n---\n\n[[plan.pdf]]\n" );
		$this->sync();
		$this->assertSame( 0, (int) get_post_thumbnail_id( $this->id( 'Trip' ) ) );
		$this->edit_after( $this->id( 'Trip' ), 'More.' );
		$this->assertStringContainsString( "cover: plan.pdf\n", $this->read( 'Trip.md' ) );
	}

	/**
	 * Images the desktop app's PHP can't read yet.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function other_images(): array {
		return array(
			'JPEG' => array( 'jpg', 'imagejpeg' ),
			'WebP' => array( 'webp', 'imagewebp' ),
			'AVIF' => array( 'avif', 'imageavif' ),
		);
	}

	/**
	 * Other kinds of images come in once whole, and follow edits.
	 *
	 * @dataProvider other_images
	 *
	 * @param string $extension Extension.
	 * @param string $save      Function that saves one.
	 */
	public function test_other_kinds_of_images_come_in_whole_and_edited( string $extension, string $save ): void {
		if ( ! function_exists( $save ) || ! wp_image_editor_supports( array( 'mime_type' => wp_check_filetype( 'a.' . $extension )['type'] ) ) ) {
			$this->markTestSkipped( 'This PHP has no ' . $extension . '.' );
		}
		$make = static function ( int $color ) use ( $save ): string {
			$image = imagecreatetruecolor( 1200, 900 );
			imagefill( $image, 0, 0, $color );
			ob_start();
			$save( $image );
			return (string) ob_get_clean();
		};
		$this->start();
		$name = 'photo.' . $extension;
		$this->put( 'Trip.md', "---\ncover: $name\n---\n\n![[$name|300]]\n" );
		$this->put( $name, substr( $make( 0xFF0000 ), 0, -20 ) );
		$this->sync();
		$this->assertSame( 0, $this->count_images() );
		$this->put( $name, $make( 0xFF0000 ) );
		$this->sync();
		$image = $this->last_attachment();
		$this->assertSame( $image, (int) get_post_thumbnail_id( $this->id( 'Trip' ) ) );
		$this->assertNotSame( array(), wp_get_attachment_metadata( $image )['sizes'] );
		$was = wp_get_attachment_url( $image );

		$this->put( $name, $make( 0x00FF00 ) );
		$this->sync();
		$this->assertSame( 1, $this->count_images() );
		$this->assertNotSame( $was, wp_get_attachment_url( $image ) );
		$this->assertStringContainsString( pathinfo( (string) get_attached_file( $image ), PATHINFO_FILENAME ), get_post( $this->id( 'Trip' ) )->post_content );
		$this->assertStringContainsString( "![[$name|300]]", $this->read( 'Trip.md' ) );
	}

	/** A photo of an iPhone is kept, though nothing here can make its sizes. */
	public function test_a_heic_photo_comes_in_once_whole(): void {
		$box   = static fn( string $name, string $data ): string => pack( 'N', 8 + strlen( $data ) ) . $name . $data;
		$photo = $box( 'ftyp', "heic\0\0\0\0mif1heic" ) . $box( 'meta', str_repeat( "\0", 60 ) ) . $box( 'mdat', str_repeat( 'x', 900 ) );
		$this->start();
		$this->put( 'Trip.md', "![[photo.heic]]\n" );
		$this->put( 'photo.heic', substr( $photo, 0, -20 ) );
		$this->sync();
		$this->assertSame( 0, $this->count_images() );
		$this->put( 'photo.heic', $photo );
		$this->sync();
		$this->assertSame( $photo, file_get_contents( (string) wp_get_original_image_path( $this->last_attachment() ) ) );
		$this->assertStringContainsString( 'wp-image-' . $this->last_attachment(), get_post( $this->id( 'Trip' ) )->post_content );
	}

	/** Large files take a while each, and a request may take 30 seconds. */
	public function test_a_documents_files_are_copied_one_request_at_a_time(): void {
		$id = $this->page( 'Trip', 'x' );
		$this->start();
		$content = $this->fill( implode( "\n\n", array_column( array_intersect_key( self::blocks(), array_flip( array( 'audio', 'video', 'PDF without preview', 'another file' ) ) ), 0 ) ) );
		Folder::paused( fn() => $this->set_content( $id, $content ) );
		Folder::mark( array( $id ) );
		$count = array();
		$turns = 0;
		do {
			FolderWork::run( new FolderSync(), 0.0 );
			$count[] = count( $this->attachments() );
			$is_said = str_contains( $this->read( 'Trip.md' ), 'attachments/' );
			$this->assertTrue( ! $is_said || 4 === end( $count ), 'No link before its file.' );
		} while ( ! $is_said && ++$turns < 20 );
		$this->assertSame( array( 1, 2, 3, 4 ), array_values( array_unique( array_filter( $count ) ) ) );
		FolderWork::run( new FolderSync() );
		$this->assertSame( 0, FolderWork::left() );
	}

	/** What a copy cut short leaves goes away, in uploads as in the folder. */
	public function test_half_a_copy_does_not_stay(): void {
		$this->start();
		$this->bring( 'in/plan.pdf' );
		$this->put( 'Trip.md', "[[plan.pdf]]\n" );
		$this->sync();
		$dir  = dirname( (string) get_attached_file( $this->last_attachment() ) );
		$half = array( $dir . '/.ride.mp4.aB3dE6gH.tmp', wp_upload_dir()['basedir'] . '/.tram.png.aB3dE6gH.tmp', $this->root . '/attachments/.ride.mp4.aB3dE6gH.tmp' );
		wp_mkdir_p( $this->root . '/attachments' );
		foreach ( $half as $file ) {
			file_put_contents( $file, 'half' );
			touch( $file, time() - 120 );
		}
		$now = $dir . '/.other.mp4.aB3dE6gH.tmp';
		file_put_contents( $now, 'half' );
		$this->sync();
		foreach ( $half as $file ) {
			$this->assertFileDoesNotExist( $file );
		}
		$this->assertFileExists( $now, 'It may still be going.' );
		unlink( $now );
	}

	/** An image that takes more memory than there is comes in without its sizes. */
	public function test_an_image_too_large_for_the_memory_comes_in_whole(): void {
		if ( '256M' !== (string) WP_MAX_MEMORY_LIMIT ) {
			$this->markTestSkipped( 'This PHP has more memory than usual.' );
		}
		$this->start();
		$this->put( 'photo.png', self::png( 5000, 5000 ) );
		$file = fopen( $this->root . '/photo.png', 'r+' );
		ftruncate( $file, FolderFiles::LIMIT );
		fclose( $file );
		$this->put( 'Trip.md', "![[photo.png]]\n" );
		$this->sync();
		$image = $this->last_attachment();
		$this->assertSame( array(), wp_get_attachment_metadata( $image )['sizes'] );
		$this->assertSame( 5000, wp_get_attachment_metadata( $image )['width'] );
		$this->assertStringContainsString( 'wp-image-' . $image, get_post( $this->id( 'Trip' ) )->post_content );
	}

	/**
	 * A block with the files it names, uploaded.
	 *
	 * @param string $block Block markup (see `blocks()`).
	 */
	private function fill( string $block ): string {
		preg_match_all( '/\{([\w-]+\.\w+)(?::id)?\}/', $block, $names );
		foreach ( array_unique( $names[1] ) as $name ) {
			$id    = $this->upload( $name );
			$block = str_replace( array( '{' . $name . ':id}', '{' . $name . '}' ), array( (string) $id, (string) wp_get_attachment_url( $id ) ), $block );
		}
		return $block;
	}

	/**
	 * Adds a paragraph at the end, as the editor would.
	 *
	 * @param int    $id   Document.
	 * @param string $text Text.
	 */
	private function edit_after( int $id, string $text ): void {
		$this->set_content( $id, get_post( $id )->post_content . "\n\n" . self::paragraph( $text ) );
	}

	/**
	 * Adds a row with files.
	 *
	 * @param int    $collection Collection.
	 * @param string $title      Title.
	 * @param int    $field      Files field.
	 * @param int[]  $files      Attachments.
	 */
	private function row( int $collection, string $title, int $field, array $files ): int {
		$row = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'         => $title,
				'status'        => 'private',
				'cortext_trait' => $collection,
				'content'       => self::paragraph( 'About ' . $title ),
				'meta'          => array( 'field-' . $field => $files ),
			)
		);
		return (int) $row['id'];
	}

	/**
	 * The files in a row's property.
	 *
	 * @param int $id    Document.
	 * @param int $field Field.
	 * @return int[]
	 */
	private function values( int $id, int $field ): array {
		return array_map( 'intval', get_post_meta( $id, 'field-' . $field, false ) );
	}

	private function id( string $title ): int {
		return (int) get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
				'fields'      => 'ids',
			)
		)[0];
	}

	private function last_attachment(): int {
		return (int) get_posts(
			array(
				'post_type'   => 'attachment',
				'post_status' => 'any',
				'fields'      => 'ids',
				'orderby'     => 'ID',
				'order'       => 'DESC',
				'numberposts' => 1,
			)
		)[0];
	}
}
