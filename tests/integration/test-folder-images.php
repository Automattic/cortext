<?php
/**
 * Integration tests for images in the folder: the ones added in Cortext go
 * to `attachments/` and are linked from the files, and the ones already in
 * the folder show in Cortext.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Markdown\Blocks;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderPaths;
use Cortext\Markdown\FolderSync;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Template;

final class Test_Folder_Images extends Folder_Test_Case {

	protected function setUp(): void {
		parent::setUp();
		require_once ABSPATH . 'wp-admin/includes/image.php';
	}

	/**
	 * Images as the editor saves them, with what the file says. `{url}` is
	 * the image's address, `{large}` and `{medium}` those of its sizes.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function images(): array {
		$block = static fn( string $attrs, string $figure, string $inner, string $img = '', string $src = '{large}', string $alt = 'Tram' ): string => '<!-- wp:image {"id":{id}' . $attrs . '} --><figure class="wp-block-image' . $figure . '">' . str_replace( '<img>', '<img src="' . $src . '" alt="' . $alt . '" class="wp-image-{id}"' . $img . '/>', $inner ) . '</figure><!-- /wp:image -->';
		$plain = ',"sizeSlug":"large","linkDestination":"none"';
		$text  = static fn( string $img ): string => 'Before <img class="wp-image-{id}"' . $img . '> after.';
		return array(
			'as added'                     => array( $block( $plain, ' size-large', '<img>' ), '![Tram](attachments/tram.png)' ),
			'no alternative text'          => array( $block( $plain, ' size-large', '<img>', '', '{large}', '' ), '![](attachments/tram.png)' ),
			'a width'                      => array( $block( ',"width":"400px","height":"auto"' . $plain, ' size-large is-resized', '<img>', ' style="width:400px;height:auto"' ), '![Tram|400](attachments/tram.png)' ),
			'both sizes'                   => array( $block( ',"width":"400px","height":"300px"' . $plain, ' size-large is-resized', '<img>', ' style="width:400px;height:300px"' ), '![Tram|400x300](attachments/tram.png)' ),
			'a width in per cent'          => array( $block( ',"width":"50%","height":"auto"' . $plain, ' size-large is-resized', '<img>', ' style="width:50%;height:auto"' ), '![Tram](attachments/tram.png)<!-- image {"width":"50%"} -->' ),
			'cropped'                      => array( $block( ',"width":"400px","height":"auto","aspectRatio":"1","scale":"cover"' . $plain, ' size-large is-resized', '<img>', ' style="aspect-ratio:1;object-fit:cover;width:400px;height:auto"' ), '![Tram|400](attachments/tram.png)<!-- image {"aspectRatio":"1","scale":"cover"} -->' ),
			'text that looks like a width' => array( $block( $plain, ' size-large', '<img>', '', '{large}', 'Line|28' ), '![Line\|28](attachments/tram.png)' ),
			'a caption'                    => array( $block( $plain, ' size-large', '<img><figcaption class="wp-element-caption">Line 28, "in" Alfama &amp; up</figcaption>' ), '![Tram](attachments/tram.png "Line 28, \"in\" Alfama & up")' ),
			'a caption with formats'       => array( $block( $plain, ' size-large', '<img><figcaption class="wp-element-caption">Line <strong>28</strong></figcaption>' ), '![Tram](attachments/tram.png "Line 28")<!-- image {"caption":"Line \u003cstrong\u003e28\u003c/strong\u003e"} -->' ),
			'a title'                      => array( $block( $plain, ' size-large', '<img>', ' title="Lisbon"' ), '![Tram](attachments/tram.png)<!-- image {"title":"Lisbon"} -->' ),
			'aligned'                      => array( $block( ',"align":"right"' . $plain, ' alignright size-large', '<img>' ), '![Tram](attachments/tram.png)<!-- image {"align":"right"} -->' ),
			'another size'                 => array( $block( ',"sizeSlug":"medium","linkDestination":"none"', ' size-medium', '<img>', '', '{medium}' ), '![Tram](attachments/tram.png)<!-- image {"size":"medium"} -->' ),
			'full size'                    => array( $block( ',"sizeSlug":"full","linkDestination":"none"', ' size-full', '<img>', '', '{url}' ), '![Tram](attachments/tram.png)<!-- image {"size":"full"} -->' ),
			'a style'                      => array( $block( ',"className":"is-style-rounded"' . $plain, ' size-large is-style-rounded', '<img>' ), '![Tram](attachments/tram.png)<!-- image {"className":"is-style-rounded"} -->' ),
			'a link'                       => array( $block( ',"sizeSlug":"large","linkDestination":"custom"', ' size-large', '<a href="https://example.com/"><img></a>' ), '[![Tram](attachments/tram.png)](https://example.com/)' ),
			'a link in another tab'        => array( $block( ',"sizeSlug":"large","linkDestination":"custom"', ' size-large', '<a href="https://example.com/" target="_blank" rel="noreferrer noopener"><img></a>' ), '[![Tram](attachments/tram.png)](https://example.com/)<!-- image {"linkTarget":"_blank","rel":"noreferrer noopener"} -->' ),
			'a link to itself'             => array( $block( ',"sizeSlug":"large","linkDestination":"media"', ' size-large', '<a href="{url}"><img></a>' ), '[![Tram](attachments/tram.png)](attachments/tram.png)' ),
			'enlarged on click'            => array( $block( ',"lightbox":{"enabled":true}' . $plain, ' size-large', '<img>' ), '![Tram](attachments/tram.png)<!-- image {"lightbox":{"enabled":true}} -->' ),
			'decorative'                   => array( $block( $plain . ',"isDecorative":true', ' size-large', '<img>', ' role="none"', '{large}', '' ), '![](attachments/tram.png)<!-- image {"isDecorative":true} -->' ),
			'without its ID'               => array( '<!-- wp:image --><figure class="wp-block-image"><img src="{large}" alt="Tram"/></figure><!-- /wp:image -->', '![Tram](attachments/tram.png)' ),
			'in text'                      => array( self::paragraph( $text( ' style="width: 150px;" src="{large}" alt="Tram"' ) ), 'Before ![Tram|150](attachments/tram.png) after.' ),
			'in a list'                    => array( '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>' . $text( ' src="{large}" alt="Tram"' ) . '</li><!-- /wp:list-item --></ul><!-- /wp:list -->', '- Before ![Tram](attachments/tram.png) after.' ),
			'in a quote'                   => array( '<!-- wp:quote --><blockquote class="wp-block-quote">' . $block( $plain, ' size-large', '<img>' ) . '</blockquote><!-- /wp:quote -->', '> ![Tram](attachments/tram.png)' ),
			'with a border'                => array( $block( ',"style":{"border":{"radius":"8px"}}' . $plain, ' size-large has-custom-border', '<img>', ' style="border-radius:8px"' ), '{"id":"file","style":{"border":{"radius":"8px"}},"sizeSlug":"large"' ),
			'in columns'                   => array( '<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column">' . $block( $plain, ' size-large', '<img>' ) . '</div><!-- /wp:column --></div><!-- /wp:columns -->', 'src="attachments/tram.png#1024x768"' ),
			'a cover block'                => array( '<!-- wp:cover {"url":"{url}","id":{id},"dimRatio":50} --><div class="wp-block-cover"><img class="wp-block-cover__image-background wp-image-{id}" alt="" src="{url}" data-object-fit="cover"/><span aria-hidden="true" class="wp-block-cover__background has-background-dim"></span><div class="wp-block-cover__inner-container">' . self::paragraph( 'Over it' ) . '</div></div><!-- /wp:cover -->', '"url":"attachments/tram.png","id":"file"' ),
		);
	}

	/**
	 * An image added in Cortext has its original in the folder and a normal
	 * link, without addresses or IDs of this workspace, and comes back the
	 * same.
	 *
	 * @dataProvider images
	 *
	 * @param string $content  Block markup.
	 * @param string $expected What the file has.
	 */
	public function test_an_image_added_in_cortext_goes_to_the_folder_and_back( string $content, string $expected ): void {
		$image = $this->image( 'tram.png', 1200, 900 );
		$id    = $this->with( 'Trip', $content, $image );
		$saved = DocumentIdentity::with_identity_blocks( get_post( $id )->post_content, false, false );
		$this->start();

		$file = $this->read( 'Trip.md' );
		$this->assertStringContainsString( $expected, $file );
		$this->assertStringNotContainsString( 'example.org', $file );
		$this->assertDoesNotMatchRegularExpression( '/wp-image-\d|"id":\d/', $file );
		$this->assertFileEquals( get_attached_file( $image ), $this->root . '/attachments/tram.png' );

		// Nothing to do on the next launch.
		$this->sync();
		$this->assertSame( $file, $this->read( 'Trip.md' ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );

		// And the file alone gives the same block, ID and all.
		$this->assertIsArray( ( new FolderSync() )->rebuild() );
		$again = get_post( $this->documents()[0] )->post_content;
		$this->assertTrue( Blocks::same( $saved, $again ), $again );
		if ( str_contains( $content, '"id"' ) || str_contains( $content, '<p>' ) ) {
			$this->assertStringContainsString( 'wp-image-' . $image, $again );
		}
		$this->assertSame( $file, $this->read( 'Trip.md' ) );
		$this->assertSame( 1, $this->count_images() );
	}

	public function test_covers_and_icons_are_files_too(): void {
		$cover = $this->image( 'lisbon.png' );
		$icon  = $this->image( 'flag.png' );
		$trips = $this->page( 'Trips', 'All.' );
		$id    = $this->page( 'Lisbon', 'Hills.', $trips );
		Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents/' . $id,
			array(
				'featured_media' => $cover,
				'meta'           => array(
					DocumentIdentity::META_KEY => wp_json_encode(
						array(
							'type' => 'image',
							'id'   => $icon,
						)
					),
				),
			)
		);
		$this->start();

		$file = $this->read( 'Trips/Lisbon.md' );
		$this->assertStringContainsString( "\ncover: ../attachments/lisbon.png\n", $file );
		$this->assertStringContainsString( '"file":"../attachments/flag.png"', $file );
		$this->assertStringNotContainsString( 'example.org', $file );
		$this->assertFileEquals( get_attached_file( $cover ), $this->root . '/attachments/lisbon.png' );

		$this->append( 'Trips/Lisbon.md', 'Edited outside.' );
		$this->ingest( 'Trips/Lisbon.md' );
		$this->assertSame( $cover, (int) get_post_thumbnail_id( $id ) );
		$this->assertStringContainsString( ':' . $icon . '}', get_post_meta( $id, DocumentIdentity::META_KEY, true ) );

		$this->assertIsArray( ( new FolderSync() )->rebuild() );
		$again = ( new FolderPaths() )->document( 'Trips/Lisbon.md' );
		$this->assertNotSame( $id, $again );
		$this->assertSame( $cover, (int) get_post_thumbnail_id( $again ) );
	}

	public function test_one_image_in_several_documents_is_one_file(): void {
		$image = $this->image( 'tram.png' );
		$one   = $this->with( 'One', self::block(), $image );
		$two   = $this->with( 'Two', self::block() . self::paragraph( 'More.' ), $image, $one );
		$this->start();
		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );
		$this->assertStringContainsString( '![Tram](../attachments/tram.png)', $this->read( 'One/Two.md' ) );
		$other = $this->read( 'One/Two.md' );

		// Taking it off one leaves the other, and so does throwing one away.
		$this->edit( $one, 'No image.' );
		$this->assertSame( $other, $this->read( 'One/Two.md' ) );
		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );

		$three = $this->with( 'Three', self::block(), $image );
		Folder::flush();
		wp_delete_post( $three, true );
		wp_trash_post( $two );
		Folder::flush();
		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );

		// Nor does deleting it for good while a document has it.
		wp_untrash_post( $two );
		wp_delete_attachment( $image, true );
		Folder::flush();
		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );
	}

	public function test_an_image_nothing_uses_follows_the_media_library(): void {
		$image = $this->image( 'tram.png' );
		$id    = $this->with( 'One', self::block(), $image );
		$this->start();
		$this->edit( $id, 'No image.' );
		wp_delete_attachment( $image, true );

		$this->assertSame( array(), $this->attachments() );
		$this->assertFileExists( $this->root . '/.trash/attachments/tram.png' );
	}

	public function test_files_cortext_did_not_put_there_are_never_written_over_or_deleted(): void {
		$this->put( 'attachments/tram.png', 'Someone else\'s.' );
		$first  = $this->image( 'tram.png' );
		$second = $this->image( 'river.png', 60, 40 );
		$this->put( 'attachments/river.png', (string) file_get_contents( get_attached_file( $second ) ) );
		$one = $this->with( 'One', self::block(), $first );
		$two = $this->with( 'Two', self::block(), $second );
		$this->start();

		$this->assertSame( array( 'attachments/river.png', 'attachments/tram-2.png', 'attachments/tram.png' ), $this->attachments() );
		$this->assertSame( 'Someone else\'s.', $this->read( 'attachments/tram.png' ) );
		$this->assertStringContainsString( '](attachments/tram-2.png)', $this->read( 'One.md' ) );
		$this->assertStringContainsString( '](attachments/river.png)', $this->read( 'Two.md' ) );

		// The same file was there already, so it isn't Cortext's to take away,
		// nor is one edited since.
		$this->put( 'attachments/tram-2.png', 'Edited.' );
		$this->edit( $one, 'No image.' );
		$this->edit( $two, 'No image.' );
		wp_delete_attachment( $first, true );
		wp_delete_attachment( $second, true );
		$this->assertSame( array( 'attachments/river.png', 'attachments/tram-2.png', 'attachments/tram.png' ), $this->attachments() );
	}

	public function test_an_image_deleted_outside_comes_back_at_the_next_start_while_something_uses_it(): void {
		$used   = $this->image( 'tram.png' );
		$unused = $this->image( 'river.png', 60, 40 );
		$this->with( 'One', self::block(), $used );
		$id = $this->with( 'Two', self::block(), $unused );
		$this->start();
		$this->edit( $id, 'No image.' );
		$file = $this->read( 'One.md' );
		unlink( $this->root . '/attachments/tram.png' );
		unlink( $this->root . '/attachments/river.png' );

		$this->sync();

		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );
		$this->assertFileEquals( get_attached_file( $used ), $this->root . '/attachments/tram.png' );
		$this->assertSame( $file, $this->read( 'One.md' ) );
	}

	public function test_images_of_documents_the_owner_cannot_open_stay_out(): void {
		$owner  = (int) wp_insert_user(
			array(
				'user_login' => 'owner-' . wp_generate_password( 6, false ),
				'user_pass'  => wp_generate_password(),
				'role'       => 'author',
			)
		);
		$secret = $this->with( 'Secret', self::paragraph( 'Mine.' ), 0 );
		$hidden = $this->image( 'secret.png', 40, 30, $secret );
		$this->with( 'Secret 2', self::block(), $hidden );
		$open  = $this->with( 'Open', self::paragraph( 'All.' ), 0 );
		$shown = $this->image( 'shown.png', 60, 40, $open );
		// Shown in one they can open, but uploaded to one they can't.
		$this->set_content( $open, self::block( $shown ) . self::block( $hidden ) );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $open, array( 'status' => 'publish' ) );
		wp_set_current_user( $owner );
		Folder::choose( $this->root, $owner );
		( new FolderSync() )->start( true );
		Folder::flush();
		$this->assertSame( array( 'attachments/shown.png' ), $this->attachments() );
		$this->assertSame( array( 'Open.md' ), Folder::files() );

		// Not theirs to open any longer: its image goes with it.
		wp_set_current_user( 1 );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $open, array( 'status' => 'private' ) );
		Folder::flush();
		$this->assertSame( array(), Folder::files() );
		$this->assertSame( array(), $this->attachments() );
		$this->assertFileDoesNotExist( $this->root . '/.trash/attachments/shown.png' );
		require_once ABSPATH . 'wp-admin/includes/user.php';
		wp_delete_user( $owner );
	}

	public function test_images_already_in_the_folder_show_in_cortext_and_stay_as_typed(): void {
		$this->put( 'photo.png', self::png( 50, 40 ) );
		$this->put( 'Pictures/my river.png', self::png( 60, 40 ) );
		$text = "![Desk](photo.png)\n\n![River|30](<Pictures/my river.png> 'Up north')\n\nIn text ![x](Pictures/my%20river.png) too.\n\n<img src=\"photo.png\" width=\"20\">\n\n![Gone](gone.png)\n";
		$this->put( 'Trip.md', "---\ncover: Pictures/my river.png\n---\n\nFirst.\n\n" . $text );
		$this->start();

		$id      = $this->documents()[0];
		$content = get_post( $id )->post_content;
		$this->assertSame( 2, $this->count_images() );
		$this->assertSame( 3, substr_count( $content, 'my-river.png' ) + substr_count( $content, '/photo.png' ) - 1 );
		$this->assertStringContainsString( '<figcaption class="wp-element-caption">Up north</figcaption>', $content );
		$this->assertStringContainsString( 'width:30px', $content );
		$this->assertStringContainsString( 'gone.png', $content );
		$cover = (int) get_post_thumbnail_id( $id );
		$this->assertGreaterThan( 0, $cover );
		$this->assertFileEquals( $this->root . '/Pictures/my river.png', get_attached_file( $cover ) );

		$this->set_content( $id, str_replace( 'First.', 'Changed.', $content ) );
		$file = $this->read( 'Trip.md' );
		$this->assertStringEndsWith( "Changed.\n\n" . $text, $file );
		$this->assertStringContainsString( "\ncover: Pictures/my river.png\n", $file );
		$this->assertSame( array(), $this->attachments() );
	}

	/**
	 * Things in the folder that aren't images Cortext may take.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function not_images(): array {
		return array(
			'a web page called an image' => array( 'a.png', '<script>alert( 1 )</script>' ),
			'a script'                   => array( 'a.php', '<?php echo 1;' ),
			'a drawing WordPress blocks' => array( 'a.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>' ),
			'one in a hidden folder'     => array( '.trash/a.png', self::png( 20, 20 ) ),
			'one over the limit'         => array( 'big.png', '' ),
			'a link out of the folder'   => array( 'out.png', '' ),
		);
	}

	/**
	 * They keep their link, and nothing is copied.
	 *
	 * @dataProvider not_images
	 *
	 * @param string $path     Path in the folder.
	 * @param string $contents Contents.
	 */
	public function test_what_is_not_an_image_of_the_folder_is_not_copied( string $path, string $contents ): void {
		$this->put( $path, $contents );
		$outside = $this->root . '-away';
		if ( 'big.png' === $path ) {
			$handle = fopen( $this->root . '/big.png', 'wb' );
			fwrite( $handle, self::png( 20, 20 ) );
			ftruncate( $handle, 100 * MB_IN_BYTES + 1 );
			fclose( $handle );
		} elseif ( 'out.png' === $path ) {
			mkdir( $outside );
			file_put_contents( $outside . '/secret.png', self::png( 20, 20 ) );
			unlink( $this->root . '/out.png' );
			symlink( $outside . '/secret.png', $this->root . '/out.png' );
		}
		$this->put( 'Trip.md', "First.\n\n![x]($path)\n" );
		$this->start();

		$this->assertSame( 0, $this->count_images() );
		$this->edit_first( 'Changed.' );
		$this->assertStringEndsWith( "Changed.\n\n![x]($path)\n", $this->read( 'Trip.md' ) );
	}

	public function test_an_image_over_the_limit_keeps_its_address(): void {
		$image  = $this->image( 'tram.png' );
		$handle = fopen( get_attached_file( $image ), 'r+b' );
		ftruncate( $handle, 100 * MB_IN_BYTES + 1 );
		fclose( $handle );
		clearstatcache();
		$this->with( 'Trip', self::block(), $image );
		$this->start();

		$this->assertSame( array(), $this->attachments() );
		$this->assertStringContainsString( wp_get_attachment_url( $image ), $this->read( 'Trip.md' ) );
	}

	public function test_an_image_renamed_with_its_link_outside_is_the_same_image(): void {
		$image = $this->image( 'tram.png' );
		$id    = $this->with( 'Trip', self::block(), $image );
		$this->start();
		rename( $this->root . '/attachments/tram.png', $this->root . '/attachments/yellow tram.png' );
		$file = str_replace( 'attachments/tram.png', 'attachments/yellow%20tram.png', $this->read( 'Trip.md' ) );
		$this->put( 'Trip.md', $file );
		$this->sync();

		$this->assertStringContainsString( 'wp-image-' . $image, get_post( $id )->post_content );
		$this->assertSame( array( 'attachments/yellow tram.png' ), $this->attachments() );
		$this->assertSame( $file, $this->read( 'Trip.md' ) );
		$this->assertSame( 1, $this->count_images() );
	}

	public function test_links_follow_a_document_that_moves_and_the_folder_stays_put(): void {
		$image = $this->image( 'tram.png' );
		$trips = $this->page( 'Trips', 'All.' );
		$id    = $this->with( 'Attachments', self::block(), $image );
		$this->start();
		$this->assertStringContainsString( '](attachments/tram.png)', $this->read( ( new FolderPaths() )->stored( $id ) ) );

		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'title' => 'Lisbon' ) );
		Folder::flush();
		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'parent' => $trips ) );
		Folder::flush();
		$this->assertStringContainsString( '](../attachments/tram.png)', $this->read( 'Trips/Lisbon.md' ) );
		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );
	}

	/** A file called `attachments.md` was there first: its images stay when it goes. */
	public function test_a_document_named_like_the_folder_does_not_take_the_images_with_it(): void {
		$image = $this->image( 'tram.png' );
		$this->put( 'attachments.md', "Notes.\n" );
		$this->put( 'attachments/Inner.md', "Inside.\n" );
		$this->with( 'Trip', self::block(), $image );
		$this->start();
		$id = ( new FolderPaths() )->document( 'attachments.md' );
		$this->assertGreaterThan( 0, $id );

		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'title' => 'Other' ) );
		Folder::flush();
		$this->sync();

		$this->assertSame( array( 'Other.md', 'Other/Inner.md', 'Trip.md' ), Folder::files() );
		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );
	}

	public function test_a_copy_cut_short_leaves_no_broken_image_and_goes_on(): void {
		$image = $this->image( 'tram.png' );
		$this->with( 'Trip', self::block(), $image );
		// What a copy that never ended leaves behind.
		$this->put( 'attachments/.tram.png.Ab12Cd34.tmp', 'Half.' );
		touch( $this->root . '/attachments/.tram.png.Ab12Cd34.tmp', time() - HOUR_IN_SECONDS );
		$this->start();
		$this->sync();

		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );
		$this->assertFileEquals( get_attached_file( $image ), $this->root . '/attachments/tram.png' );
	}

	public function test_a_file_is_not_written_while_its_image_cannot_be_copied(): void {
		$image = $this->image( 'tram.png' );
		$this->with( 'Trip', self::block(), $image );
		$this->put( 'attachments', 'A file in the way.' );
		$this->start();
		$this->assertSame( array(), Folder::files() );
		$this->assertCount( 1, Folder::pending() );

		unlink( $this->root . '/attachments' );
		$this->sync();
		$this->assertStringContainsString( '![Tram](attachments/tram.png)', $this->read( 'Trip.md' ) );
	}

	public function test_an_image_from_before_the_app_changed_port_is_still_found(): void {
		$image = $this->image( 'tram.png' );
		$local = static fn(): string => 'http://127.0.0.1:9403';
		$url   = 'http://127.0.0.1:9402/wp-content/' . ltrim( str_replace( content_url(), '', wp_get_attachment_url( $image ) ), '/' );
		$dirs  = static function ( array $dir ): array {
			$dir['baseurl'] = str_replace( 'http://example.org', 'http://127.0.0.1:9403', $dir['baseurl'] );
			return $dir;
		};
		add_filter( 'upload_dir', $dirs );
		$this->with( 'Trip', '<!-- wp:image --><figure class="wp-block-image"><img src="' . $url . '" alt="Tram"/></figure><!-- /wp:image -->', $image );
		$this->start();
		remove_filter( 'upload_dir', $dirs );
		unset( $local );

		$this->assertStringContainsString( '![Tram](attachments/tram.png)', $this->read( 'Trip.md' ) );
	}

	public function test_templates_carry_their_images_too(): void {
		$image = $this->image( 'tram.png' );
		$made  = ( new \Cortext\Templates() )->create(
			array(
				'kind'    => \Cortext\Templates::KIND_PAGE,
				'title'   => 'Trip plan',
				'content' => self::block( $image ),
			)
		);
		$this->put( 'photo.png', self::png( 50, 40 ) );
		$this->put( '.templates/Photos.md', "![Desk](../photo.png)\n" );
		$this->start();

		$this->assertStringContainsString( '![Tram](../attachments/tram.png)', $this->read( '.templates/Trip plan.md' ) );
		$this->assertStringEndsWith( "![Desk](../photo.png)\n", $this->read( '.templates/Photos.md' ) );
		$photos = get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
				'title'       => 'Photos',
			)
		);
		$this->assertStringContainsString( 'wp-image-', $photos[0]->post_content );

		// A template is a use like any other.
		wp_delete_attachment( $image, true );
		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );
		$this->assertIsArray( $made );
	}

	public function test_a_document_moved_outside_keeps_its_images(): void {
		$this->put( 'photo.png', self::png( 50, 40 ) );
		$this->put( 'Trip.md', "First.\n\n![Desk](photo.png)\n" );
		$this->start();
		$id = $this->documents()[0];
		wp_mkdir_p( $this->root . '/Deep' );
		rename( $this->root . '/Trip.md', $this->root . '/Deep/Trip.md' );
		$this->sync();
		$this->sync();

		$this->assertStringContainsString( 'wp-image-', get_post( $id )->post_content );
		$this->assertStringContainsString( '![Desk](../photo.png)', $this->read( 'Deep/Trip.md' ) );
		$this->assertSame( 1, $this->count_images() );
	}

	public function test_an_image_that_stops_cortext_does_not_stop_its_document(): void {
		$this->put( 'photo.png', self::png( 50, 40 ) );
		$this->put( 'Trip.md', "First.\n\n![Desk](photo.png)\n" );
		$crash = static function (): void {
			throw new \Error( 'Out of memory.' );
		};
		add_filter( 'wp_insert_attachment_data', $crash );
		for ( $i = 0; $i < 4; $i++ ) {
			try {
				0 === $i ? $this->start() : $this->sync();
			} catch ( \Error $e ) {
				$this->assertSame( 'Out of memory.', $e->getMessage() );
			}
		}
		remove_filter( 'wp_insert_attachment_data', $crash );

		$this->assertStringContainsString( 'First.', get_post( $this->documents()[0] )->post_content );
		$this->assertStringEndsWith( "First.\n\n![Desk](photo.png)\n", $this->read( 'Trip.md' ) );
	}

	public function test_a_folder_from_before_images_gets_them(): void {
		$image = $this->image( 'tram.png' );
		$this->start();
		$id = $this->with( 'Trip', self::block(), $image );
		Folder::flush();
		// As the version before left it.
		$this->put( 'Trip.md', str_replace( 'attachments/tram.png', wp_get_attachment_url( $image ), $this->read( 'Trip.md' ) ) );
		unlink( $this->root . '/attachments/tram.png' );
		update_post_meta( $id, FolderSync::FILE_HASH, sha1( $this->read( 'Trip.md' ) ) );
		foreach ( array( '_cortext_file_image', '_cortext_file_image_state' ) as $key ) {
			delete_post_meta_by_key( $key );
		}
		update_option( 'cortext_markdown_folder_format', 2 );

		$this->sync();

		$this->assertStringContainsString( '![Tram](attachments/tram.png)', $this->read( 'Trip.md' ) );
		$this->assertSame( array( 'attachments/tram.png' ), $this->attachments() );
	}

	private static function block( string|int $id = '{id}' ): string {
		$url = is_int( $id ) ? wp_get_attachment_url( $id ) : '{url}';
		return '<!-- wp:image {"id":' . $id . ',"sizeSlug":"full","linkDestination":"none"} --><figure class="wp-block-image size-full"><img src="' . $url . '" alt="Tram" class="wp-image-' . $id . '"/></figure><!-- /wp:image -->';
	}

	/**
	 * A document with some markup, where an image's ID and addresses go.
	 *
	 * @param string $title     Title.
	 * @param string $content   Block markup.
	 * @param int    $image     Image ID.
	 * @param int    $parent_id Page it's in.
	 */
	private function with( string $title, string $content, int $image, int $parent_id = 0 ): int {
		$swap = array(
			'{id}'     => (string) $image,
			'{url}'    => (string) wp_get_attachment_url( $image ),
			'{large}'  => (string) wp_get_attachment_image_url( $image, 'large' ),
			'{medium}' => (string) wp_get_attachment_image_url( $image, 'medium' ),
		);
		$id   = $this->page( $title, 'Text.', $parent_id );
		$this->set_content( $id, strtr( $content, $swap ) );
		return $id;
	}

	private function set_content( int $id, string $content ): void {
		$this->assertIsArray( Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'content' => $content ) ) );
		Folder::flush();
	}

	private function edit_first( string $text ): void {
		$id = $this->documents()[0];
		$this->set_content( $id, str_replace( 'First.', $text, get_post( $id )->post_content ) );
	}

	private function count_images(): int {
		return count(
			get_posts(
				array(
					'post_type'   => 'attachment',
					'post_status' => 'any',
					'numberposts' => -1,
					'fields'      => 'ids',
				)
			)
		);
	}
}
