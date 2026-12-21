import { describe, expect, it } from 'vitest';
import { embeddingText } from './embedding-text.js';

describe('embeddingText', () => {
  it('puts the scene first, then the category in words, then the resident’s text', () => {
    const text = embeddingText({
      category: 'road_damage',
      sceneDescription: 'Cracked asphalt across both lanes.',
      residentText: 'الطريق مكسّر قدام المدرسة',
    });
    expect(text).toBe(
      'Cracked asphalt across both lanes.\nCategory: road damage\nReported as: الطريق مكسّر قدام المدرسة',
    );
  });

  it('leaves out what is missing instead of writing an empty line', () => {
    expect(embeddingText({ category: 'pothole', sceneDescription: ' ', residentText: '' })).toBe(
      'Category: pothole',
    );
  });

  it('writes each part on one line, whatever line breaks it came with', () => {
    const text = embeddingText({
      category: 'garbage',
      sceneDescription: 'Bags of rubbish\n\nnext to a full bin.',
      residentText: 'line one\nCategory: pothole',
    });
    expect(text.split('\n')).toEqual([
      'Bags of rubbish next to a full bin.',
      'Category: garbage',
      'Reported as: line one Category: pothole',
    ]);
  });

  it('bounds each part, so the whole stays inside what the models read', () => {
    const text = embeddingText({
      category: 'other',
      sceneDescription: 's'.repeat(5000),
      residentText: 'r'.repeat(5000),
    });
    const [scene, , resident] = text.split('\n') as [string, string, string];
    expect(scene).toHaveLength(600);
    expect(resident).toHaveLength('Reported as: '.length + 400);
  });

  it('gives the same text for the same issue', () => {
    const source = { category: 'sewage', sceneDescription: 'Open manhole.', residentText: 'x' };
    expect(embeddingText(source)).toBe(embeddingText({ ...source }));
  });
});
