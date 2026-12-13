import { BadRequestException, ConflictException, Injectable, NotFoundException, UnsupportedMediaTypeException } from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import { IMAGE_RULE, isAssetName, referenceTexts, type FolderImageDto, type ImageDto } from '@work-diary/shared';
import { ContentRootService } from '../content-root/content-root.service';
import { readAsset, saveAsset } from './asset-files';
import { EntriesService } from './entries.service';
import { kebabName } from './file-names';
import { imageTypeOf, type ImageType } from './image-type';
import { mayReferTo, unreferencedImages, type Image } from './unused-images';

/** File names Windows keeps for devices, whatever their extension. */
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/;

export interface StoredImage {
  content: Buffer;
  contentType: string;
}

/** The kebab form of an image's own name, with an extension that suits its content. */
function fileNameFor(original: string, type: ImageType): { stem: string; extension: string } {
  const { name, ext } = path.posix.parse(original);
  const written = ext.slice(1).toLowerCase();
  const stem = kebabName(name) || 'image';
  return {
    stem: DEVICE_NAME.test(stem) ? `${stem}-image` : stem,
    extension: type.extensions.includes(written) ? written : type.extensions[0],
  };
}

/** The names of a folder's files; none where there is no folder. */
async function fileNames(folder: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(folder, { withFileTypes: true });
    return entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name);
  } catch (err: unknown) {
    if (['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) return [];
    throw err;
  }
}

/** The images of documents: each in the `assets` folder beside the document that links it. */
@Injectable()
export class ImagesService {
  constructor(
    private readonly entries: EntriesService,
    private readonly contentRoot: ContentRootService,
  ) {}

  /** Saves an image for the document, under a name made from the one it had. */
  async add(slug: string, original: unknown, content: unknown): Promise<ImageDto> {
    if (typeof original !== 'string' || original === '' || /[/\\\0]/.test(original)) {
      throw new BadRequestException('"name" must be a file name');
    }
    const folder = await this.entries.assetsFolderForWriting(slug);
    // Not a Buffer where the request had no body.
    const type = Buffer.isBuffer(content) ? imageTypeOf(content) : undefined;
    if (!Buffer.isBuffer(content) || !type) {
      throw new UnsupportedMediaTypeException(IMAGE_RULE);
    }

    const { stem, extension } = fileNameFor(original, type);
    return { name: await saveAsset(folder, stem, `.${extension}`, content) };
  }

  /** The images of the document's folder by name, those added to it by hand among them. */
  async list(slug: string): Promise<FolderImageDto[]> {
    const folder = await this.entries.assetsFolderOf(slug);
    // By the rule a delete goes by, so that what the document would keep is listed as in it.
    const texts = referenceTexts((await this.entries.findOne(slug)).body);

    const images: (Image & { size: number })[] = [];
    for (const name of (await fileNames(folder)).sort()) {
      if (!isAssetName(name)) continue;
      const content = await readAsset(folder, name);
      if (content && imageTypeOf(content)) images.push({ folder, name, size: content.length });
    }

    const unused = new Set(await unreferencedImages(this.contentRoot.getRoot(), images));
    return images.map((image) => ({
      name: image.name,
      size: image.size,
      inDocument: texts.some((text) => mayReferTo(text, path.dirname(folder), image)),
      used: !unused.has(image),
    }));
  }

  /** Deletes an image of the document's folder that no Markdown file of the diary refers to. */
  async remove(slug: string, name: string): Promise<void> {
    await this.entries.assetsFolderForWriting(slug);
    const file = await this.fileOf(slug, name);
    const unused = await unreferencedImages(this.contentRoot.getRoot(), [{ folder: path.dirname(file), name }]);
    if (unused.length === 0) throw new ConflictException(`"${name}" cannot be deleted: a document refers to it`);
    await fs.rm(file, { force: true });
  }

  /** Where an image of the document's folder is. */
  async fileOf(slug: string, name: string): Promise<string> {
    await this.read(slug, name);
    return path.join(await this.entries.assetsFolderOf(slug), name);
  }

  /** An image of the document's folder. Anything there that is not an image is not given out. */
  async read(slug: string, name: string): Promise<StoredImage> {
    const missing = new NotFoundException(`No image "${name}"`);
    if (!isAssetName(name)) throw missing;
    const folder = await this.entries.assetsFolderOf(slug);
    const content = await readAsset(folder, name);
    if (!content) throw missing;
    const type = imageTypeOf(content);
    if (!type) throw missing;
    return { content, contentType: type.contentType };
  }
}
