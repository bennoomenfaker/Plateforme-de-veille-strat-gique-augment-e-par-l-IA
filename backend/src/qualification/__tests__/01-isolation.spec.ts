import { NotFoundException } from '@nestjs/common';
import { QualificationService } from '../qualification.service';

describe('1. Isolation inter-projets (négatif)', () => {
  it('refuse un document du projet A qualifié sous le projet B, sans appeler le moteur ni écrire', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const transaction = jest.fn();
    const prisma: any = {
      processedItem: { findFirst },
      $transaction: transaction,
    };

    const service = new QualificationService(prisma);

    await expect(
      service.qualifyDocument('projet-B', 'item-du-projet-A', 'MANUAL'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'item-du-projet-A', project_id: 'projet-B' },
    });
    // Le moteur n'est jamais appelé : aucune transaction, aucune écriture.
    expect(transaction).not.toHaveBeenCalled();
  });

  it('refuse aussi un document inexistant', async () => {
    const prisma: any = {
      processedItem: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(),
    };
    const service = new QualificationService(prisma);

    await expect(service.qualifyDocument('p', 'inconnu')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
