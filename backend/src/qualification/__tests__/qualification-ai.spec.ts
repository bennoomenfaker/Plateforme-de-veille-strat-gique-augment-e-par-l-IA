import { QualificationAiService, validateOpinion } from '../qualification-ai.service';

const content = 'La STEG annonce un projet pilote d’hydrogène vert à Gabès.';
const good = {
  decision: 'KEEP', nature: 'OPPORTUNITY', confidence: 0.7, justification: 'Projet concret.',
  citations: ['un projet pilote d’hydrogène vert'],
};

describe('Second avis IA de qualification', () => {
  it('accepte une réponse dont les citations existent', () => {
    expect(validateOpinion(good, content).proposed_decision).toBe('KEEP');
  });
  it.each([
    [{ citations: ['une usine géante inaugurée hier'] }],
    [{ citations: [] }],
    [{ decision: 'MAYBE' }],
    [{ confidence: 3 }],
  ])('rejette %j', (override) => {
    expect(() => validateOpinion({ ...good, ...override }, content)).toThrow('Avis IA rejeté');
  });
  it('refuse un document non ambigu sans appeler le LLM', async () => {
    const prisma: any = {
      documentQualification: {
        findFirst: jest.fn().mockResolvedValue({ decision: 'KEEP', found_required: [], found_excluded: [] }),
      },
    };
    const llm: any = { generate: jest.fn() };
    await expect(new QualificationAiService(prisma, llm).propose('p', 'q', 'u')).rejects.toThrow('ambigus');
    expect(llm.generate).not.toHaveBeenCalled();
  });
});
